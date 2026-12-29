// HTML-szöveggé alakítja az értéket, és kódolja a HTML-ben veszélyes karaktereket.
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    })[character]);
}

// A pozitív mennyiségű készletelemekből HTML-listát készít.
function renderStock(stock) {
    const availableStock = stock.filter((entry) => Number(entry.quantity) > 0);
    if (availableStock.length === 0) {
        return '<p class="storage-state">Ebben a tárolóban nincs nyilvántartott tárgy.</p>';
    }

    return `<ul class="storage-stock-list">${availableStock.map((entry) => `
        <li><span>${escapeHtml(entry.item_name)}</span><strong>${escapeHtml(entry.quantity)} db</strong></li>
    `).join('')}</ul>`;
}

// JSON API-kérést küld, ellenőrzi a választ, majd visszaadja a választörzset.
async function apiRequest(url, method = 'GET', body) {
    const response = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
    });
    let payload = null;
    if (response.status !== 204) payload = await response.json();
    if (!response.ok) throw new Error(payload?.error || `HTTP ${response.status}`);
    return payload;
}

// Megnyit egy űrlap párbeszédablakot, végrehajtja a megadott műveletet, és jelzi a hibákat.
function showActionDialog(app, title, fields, action) {
    const dialog = app.querySelector('#storage-action-dialog');
    dialog.innerHTML = `<form class="storage-action-form">
        <h2>${escapeHtml(title)}</h2>
        <div class="storage-dialog-fields">${fields}</div>
        <p class="storage-dialog-error" role="alert" hidden></p>
        <footer><button type="button" class="storage-dialog-cancel">Mégse</button><button type="submit">Mentés</button></footer>
    </form>`;
    const form = dialog.querySelector('form');
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const submit = form.querySelector('[type="submit"]');
        const error = form.querySelector('.storage-dialog-error');
        submit.disabled = true;
        error.hidden = true;
        try {
            await action(new FormData(form));
            dialog.close();
            window.dispatchEvent(new Event('storage-changed'));
        } catch (reason) {
            error.textContent = reason.message || 'A művelet nem sikerült.';
            error.hidden = false;
        } finally {
            submit.disabled = false;
        }
    });
    dialog.querySelector('.storage-dialog-cancel').addEventListener('click', () => dialog.close());
    dialog.showModal();
    form.querySelector('input, select, textarea')?.focus();
}

// HTML-mezőként formáz egy egyszerű szöveges vagy más típusú beviteli mezőt.
function storageField(name, label, value = '', type = 'text', required = true) {
    return `<label>${escapeHtml(label)}<input name="${escapeHtml(name)}" type="${escapeHtml(type)}" value="${escapeHtml(value)}" ${required ? 'required' : ''}></label>`;
}

// HTML-mezőként formáz egy legördülő listát a megadott lehetőségekkel.
function storageSelectField(name, label, options) {
    return `<label>${escapeHtml(label)}<select name="${escapeHtml(name)}" required>${options.map((option) => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`).join('')}</select></label>`;
}

// Fastruktúrává alakítja a tárolókat, és kiszámítja az alárendelt készletösszegeket.
function makeTreeNodes(storages, stock) {
    const storageById = new Map(storages.map((storage) => [storage.id, storage]));
    const totals = new Map(storages.map((storage) => [storage.id, 0]));
    for (const entry of stock) {
        let storageId = entry.storage_id;
        const quantity = Number(entry.quantity) || 0;
        while (storageById.has(storageId)) {
            totals.set(storageId, totals.get(storageId) + quantity);
            storageId = storageById.get(storageId).parent_id;
            if (storageId == null) break;
        }
    }

    const nodes = new Map(storages.map((storage) => [storage.id, {
        id: String(storage.id),
        text: `${storage.name} (${totals.get(storage.id)} db)`,
        children: [],
        data: { storageId: storage.id, name: storage.name, description: storage.description },
    }]));
    const roots = [];

    for (const storage of storages) {
        const node = nodes.get(storage.id);
        if (storage.parent_id == null || !nodes.has(storage.parent_id)) roots.push(node);
        else nodes.get(storage.parent_id).children.push(node);
    }
    return roots;
}

// Inicializálja a tárolófát, betölti a kijelölt tároló adatait, és figyeli a változásokat.
function installStorageTree(roots) {
    const app = document.querySelector('#app');
    if (!app) return;
    app.storageTreeRoots = roots;

    const initialize = (treeElement) => {
        if (window.jQuery(treeElement).data('jstree')) return;
        const tree = window.jQuery(treeElement);
        tree.on('ready.jstree', () => {
            if (!app.pendingStorageTreeState) return;
            tree.jstree(true).set_state(app.pendingStorageTreeState);
            app.pendingStorageTreeState = null;
        });
        tree.jstree({
            core: {
                data: app.storageTreeRoots,
                themes: { icons: false, dots: false, stripes: false },
            },
            plugins: ['state'],
            state: { key: 'warehouse-storage-tree', ttl: false },
        });

        tree.on('select_node.jstree', async (event, data) => {
            const panel = document.querySelector('#storage-items');
            if (!panel) return;
            const { storageId, description } = data.node.data;
            const storageName = data.node.data.name;
            panel.innerHTML = `<h2>${escapeHtml(storageName)}</h2><p class="storage-state" role="status">Tárgyak betöltése…</p>`;

            try {
                const response = await fetch(`/api/storages/${encodeURIComponent(storageId)}`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const { storage } = await response.json();
                if (tree.jstree(true).get_selected()[0] !== data.node.id) return;
                const detail = storage.description || description;
                panel.innerHTML = `<h2>${escapeHtml(storage.name)}</h2>${detail ? `<p class="storage-description">${escapeHtml(detail)}</p>` : ''}${renderStock(storage.stock ?? [])}`;
            } catch (error) {
                console.error('Nem sikerült betölteni a tároló készletét:', error);
                if (tree.jstree(true).get_selected()[0] !== data.node.id) return;
                panel.innerHTML = `<h2>${escapeHtml(storageName)}</h2><p class="storage-state storage-error" role="alert">A tároló tárgyainak betöltése nem sikerült.</p>`;
            }
        });

    };

    if (!app.dataset.storageTreeObserver) {
        app.dataset.storageTreeObserver = 'true';
        const observer = new MutationObserver(() => {
            const treeElement = app.querySelector('#storage-tree');
            if (treeElement) initialize(treeElement);
        });
        observer.observe(app, { childList: true, subtree: true });
        installStorageMenuHandlers(app);
        window.addEventListener('storage-changed', () => {
            if (window.location.pathname !== '/') return;
            const currentTree = window.jQuery('#storage-tree');
            if (currentTree.length && currentTree.data('jstree')) {
                app.pendingStorageTreeState = currentTree.jstree(true).get_state();
            }
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
    }
    const existingTree = app.querySelector('#storage-tree');
    if (existingTree) initialize(existingTree);
}

// Kijelöli a tárolófát, majd a megadott képernyőpozícióban megjeleníti a műveleti menüt.
function openStorageMenu(app, tree, node, x, y) {
    tree.jstree('deselect_all');
    tree.jstree('select_node', node);
    const menu = app.querySelector('#storage-context-menu');
    menu.dataset.storageId = node.data.storageId;
    menu.hidden = false;
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
}

// Egérrel és érintéssel elérhető tárolóműveleteket köt a felülethez.
function installStorageMenuHandlers(app) {
    let pressTimer = null;
    let pressOrigin = null;
    let suppressTreeClickUntil = 0;

    app.addEventListener('pointerdown', (event) => {
        const anchor = event.target.closest('#storage-tree .jstree-anchor');
        if (!anchor || (event.pointerType !== 'touch' && event.pointerType !== 'pen')) return;
        const tree = window.jQuery('#storage-tree');
        const node = tree.jstree('get_node', anchor);
        if (!node?.data?.storageId) return;
        pressOrigin = { x: event.clientX, y: event.clientY };
        pressTimer = window.setTimeout(() => {
            pressTimer = null;
            suppressTreeClickUntil = Date.now() + 700;
            openStorageMenu(app, tree, node, event.clientX, event.clientY);
        }, 600);
    });

    const stopPress = () => {
        if (pressTimer !== null) window.clearTimeout(pressTimer);
        pressTimer = null;
        pressOrigin = null;
    };
    app.addEventListener('pointerup', stopPress);
    app.addEventListener('pointercancel', stopPress);
    app.addEventListener('pointermove', (event) => {
        if (!pressOrigin) return;
        if (Math.abs(event.clientX - pressOrigin.x) > 10 || Math.abs(event.clientY - pressOrigin.y) > 10) stopPress();
    });

    app.addEventListener('click', async (event) => {
        const menu = app.querySelector('#storage-context-menu');
        const menuAction = event.target.closest('[data-storage-action]');
        if (!menuAction) {
            if (Date.now() < suppressTreeClickUntil && event.target.closest('#storage-tree .jstree-anchor')) return;
            if (!event.target.closest('#storage-context-menu')) menu.hidden = true;
            return;
        }

        event.preventDefault();
        menu.hidden = true;
        const storageId = Number(menu.dataset.storageId);
        const action = menuAction.dataset.storageAction;
        const node = window.jQuery('#storage-tree').jstree('get_node', String(storageId));
        const storageName = node.data.name;

        if (action === 'add-storage') {
            showActionDialog(app, 'Al-tároló hozzáadása',
                `${storageField('name', 'Tároló neve')}${storageField('description', 'Leírás', '', 'text', false)}`,
                (form) => apiRequest('/api/storages', 'POST', {
                    parent_id: storageId,
                    name: String(form.get('name')).trim(),
                    description: String(form.get('description')).trim() || null,
                }));
        } else if (action === 'add-item') {
            showActionDialog(app, 'Új tárgy behelyezése',
                `${storageField('name', 'Tárgy neve')}${storageField('description', 'Leírás', '', 'text', false)}<label>Mennyiség<input name="quantity" type="number" min="1" step="1" value="1" required></label>`,
                async (form) => {
                    const item = await apiRequest('/api/items', 'POST', {
                        name: String(form.get('name')).trim(),
                        description: String(form.get('description')).trim() || null,
                    });
                    await apiRequest('/api/movements', 'POST', {
                        item_id: item.id,
                        movement_type: 'IN',
                        destination_storage_id: storageId,
                        quantity: Number(form.get('quantity')),
                        note: 'Tárgy felvétele a tároló menüjéből',
                    });
                });
        } else if (action === 'move-storage') {
            try {
                const { storages } = await apiRequest('/api/storages');
                const childrenByParent = new Map();
                for (const storage of storages) {
                    if (!childrenByParent.has(storage.parent_id)) childrenByParent.set(storage.parent_id, []);
                    childrenByParent.get(storage.parent_id).push(storage.id);
                }
                const excludedIds = new Set([storageId]);
                const pending = [storageId];
                while (pending.length) {
                    const parentId = pending.pop();
                    for (const childId of childrenByParent.get(parentId) ?? []) {
                        if (!excludedIds.has(childId)) {
                            excludedIds.add(childId);
                            pending.push(childId);
                        }
                    }
                }
                const destinationOptions = [
                    { value: '', label: 'Gyökérszint' },
                    ...storages.filter((entry) => !excludedIds.has(entry.id)).map((entry) => ({
                        value: entry.id,
                        label: entry.path,
                    })),
                ];
                showActionDialog(app, `Tároló áthelyezése: ${storageName}`,
                    storageSelectField('parent_id', 'Új szülő-tároló', destinationOptions),
                    (form) => apiRequest(`/api/storages/${storageId}`, 'PATCH', {
                        parent_id: form.get('parent_id') === '' ? null : Number(form.get('parent_id')),
                    }));
            } catch (error) {
                showActionDialog(app, 'Áthelyezés nem sikerült', `<p>${escapeHtml(error.message)}</p>`, async () => {});
            }
        } else if (action === 'rename-storage') {
            showActionDialog(app, 'Tároló átnevezése', storageField('name', 'Tároló neve', storageName),
                (form) => apiRequest(`/api/storages/${storageId}`, 'PATCH', { name: String(form.get('name')).trim() }));
        } else if (action === 'delete-storage') {
            if (!window.confirm(`Biztosan törlöd ezt a tárolót: ${storageName}?`)) return;
            try {
                await apiRequest(`/api/storages/${storageId}`, 'DELETE');
                window.dispatchEvent(new Event('storage-changed'));
            } catch (error) {
                showActionDialog(app, 'A törlés nem sikerült', `<p>${escapeHtml(error.message)}</p>`, async () => {});
            }
        }
    });

    app.addEventListener('contextmenu', (event) => {
        const anchor = event.target.closest('#storage-tree .jstree-anchor');
        if (!anchor) return;
        event.preventDefault();
        const tree = window.jQuery('#storage-tree');
        const node = tree.jstree('get_node', anchor);
        openStorageMenu(app, tree, node, event.clientX, event.clientY);
    });

    document.addEventListener('click', (event) => {
        if (event.target.closest('#storage-context-menu')) return;
        const menu = app.querySelector('#storage-context-menu');
        if (menu) menu.hidden = true;
    });
}

// Betölti a főoldal sablonját, a tárolókat és a készletet, majd előkészíti a tárolófát.
export default async function main() {
    let template;
    try {
        const response = await fetch('/pages/main');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        template = await response.text();
    } catch (error) {
        console.error('Nem sikerült betölteni a főoldalt:', error);
        return '<h1>Hiba</h1><p>A főoldal betöltése nem sikerült.</p>';
    }

    let storages;
    let stock;
    try {
        const [storageResponse, stockResponse] = await Promise.all([
            fetch('/api/storages'),
            fetch('/api/stock'),
        ]);
        if (!storageResponse.ok) throw new Error(`Tárolók: HTTP ${storageResponse.status}`);
        if (!stockResponse.ok) throw new Error(`Készlet: HTTP ${stockResponse.status}`);
        const storagePayload = await storageResponse.json();
        const stockPayload = await stockResponse.json();
        storages = storagePayload.storages;
        stock = stockPayload.stock;
    } catch (error) {
        console.error('Nem sikerült betölteni a tárolókat:', error);
        return template
            .replace('__STORAGE_COUNT__', '')
            .replace('__STORAGE_CONTENT__', '<p class="storage-state storage-error" role="alert">A tárolók betöltése nem sikerült. Próbáld újra később.</p>');
    }

    if (!Array.isArray(storages) || storages.length === 0) {
        return template
            .replace('__STORAGE_COUNT__', '<span class="storage-count">0 tároló</span>')
            .replace('__STORAGE_CONTENT__', '<p class="storage-state">Még nincs tároló az adatbázisban.</p>');
    }

    const roots = makeTreeNodes(storages, Array.isArray(stock) ? stock : []);
    installStorageTree(roots);
    return template
        .replace('__STORAGE_COUNT__', `<span class="storage-count">${storages.length} tároló</span>`)
        .replace('__STORAGE_CONTENT__', `<div id="storage-tree" class="storage-tree" aria-label="Tárolók fastruktúrája"></div><section id="storage-items" class="storage-items" aria-live="polite"><p class="storage-state">Válassz ki egy tárolót a tárgyak megtekintéséhez.</p></section>`);
}
