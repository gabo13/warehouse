PRAGMA foreign_keys = ON;

-- ============================================================
-- RAKTÁROZÁSI ADATBÁZIS
-- SQLite
--
-- storage          : tárolók, hierarchikus felépítéssel
-- storage_image    : tároló képei
-- item         : anyagok
-- item_image   : anyag képei
-- item_stock   : aktuális készlet tárolónként
-- stock_movement   : készletmozgások naplója
--
-- Az anyag teljes készlete a item_stock táblából számítható.
-- ============================================================


-- ============================================================
-- TÁROLÓK
-- ============================================================

CREATE TABLE storage (
    id              INTEGER PRIMARY KEY,
    parent_id       INTEGER NULL,
    name            TEXT NOT NULL,
    description     TEXT,

    FOREIGN KEY (parent_id)
        REFERENCES storage(id)
        ON DELETE RESTRICT
);

CREATE INDEX idx_storage_parent
    ON storage(parent_id);


-- ============================================================
-- TÁROLÓ KÉPEK
-- ============================================================

CREATE TABLE storage_image (
    id              INTEGER PRIMARY KEY,
    storage_id      INTEGER NOT NULL,
    filename        TEXT NOT NULL,
    description     TEXT,

    FOREIGN KEY (storage_id)
        REFERENCES storage(id)
        ON DELETE CASCADE
);

CREATE INDEX idx_storage_image_storage
    ON storage_image(storage_id);


-- ============================================================
-- ANYAGOK
-- ============================================================

CREATE TABLE item (
    id              INTEGER PRIMARY KEY,
    name            TEXT NOT NULL,
    description     TEXT
);

CREATE INDEX idx_item_name
    ON item(name);


-- ============================================================
-- ANYAG KÉPEK
-- ============================================================

CREATE TABLE item_image (
    id              INTEGER PRIMARY KEY,
    item_id     INTEGER NOT NULL,
    filename        TEXT NOT NULL,
    description     TEXT,

    FOREIGN KEY (item_id)
        REFERENCES item(id)
        ON DELETE CASCADE
);

CREATE INDEX idx_item_image_item
    ON item_image(item_id);

-- ============================================================
--
-- 
--
-- ============================================================
CREATE TABLE category (
    id     INTEGER PRIMARY KEY,
    name   TEXT NOT NULL
);
CREATE TABLE item_category (
    category_id INTEGER NOT NULL,
    item_id INTEGER NOT NULL,
    
    PRIMARY KEY (item_id, category_id),
    
    FOREIGN KEY (category_id)
	REFERENCES category(id)
	ON DELETE RESTRICT,
    
    FOREIGN KEY (item_id)
	REFERENCES item(id)
	ON DELETE RESTRICT
);
-- ============================================================
-- KÉSZLET
--
-- Egy anyag egy adott tárolóban egy sorban szerepel.
--
-- quantity = aktuálisan ott lévő darabszám
-- ============================================================

CREATE TABLE item_stock (
    storage_id      INTEGER NOT NULL,
    item_id     INTEGER NOT NULL,
    quantity        INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (storage_id, item_id),

    FOREIGN KEY (storage_id)
        REFERENCES storage(id)
        ON DELETE RESTRICT,

    FOREIGN KEY (item_id)
        REFERENCES item(id)
        ON DELETE RESTRICT,

    CHECK (quantity >= 0)
);

CREATE INDEX idx_item_stock_item
    ON item_stock(item_id);


-- ============================================================
-- KÉSZLETMŰVELETEK
--
-- IN:
--     source_storage_id      = NULL
--     destination_storage_id = cél
--
-- OUT:
--     source_storage_id      = forrás
--     destination_storage_id = NULL
--
-- TRANSFER:
--     source_storage_id      = forrás
--     destination_storage_id = cél
-- ============================================================

CREATE TABLE stock_movement (
    id                      INTEGER PRIMARY KEY,

    item_id             INTEGER NOT NULL,

    movement_type           TEXT NOT NULL,

    source_storage_id       INTEGER NULL,
    destination_storage_id  INTEGER NULL,

    quantity                INTEGER NOT NULL,

    created_at              TEXT NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    note                    TEXT,

    FOREIGN KEY (item_id)
        REFERENCES item(id)
        ON DELETE RESTRICT,

    FOREIGN KEY (source_storage_id)
        REFERENCES storage(id)
        ON DELETE RESTRICT,

    FOREIGN KEY (destination_storage_id)
        REFERENCES storage(id)
        ON DELETE RESTRICT,

    CHECK (quantity > 0),

    CHECK (
        movement_type IN ('IN', 'OUT', 'TRANSFER')
    ),

    CHECK (
        (movement_type = 'IN'
            AND source_storage_id IS NULL
            AND destination_storage_id IS NOT NULL)

        OR

        (movement_type = 'OUT'
            AND source_storage_id IS NOT NULL
            AND destination_storage_id IS NULL)

        OR

        (movement_type = 'TRANSFER'
            AND source_storage_id IS NOT NULL
            AND destination_storage_id IS NOT NULL
            AND source_storage_id != destination_storage_id)
    )
);

CREATE INDEX idx_stock_movement_item
    ON stock_movement(item_id);

CREATE INDEX idx_stock_movement_source
    ON stock_movement(source_storage_id);

CREATE INDEX idx_stock_movement_destination
    ON stock_movement(destination_storage_id);

CREATE INDEX idx_stock_movement_created
    ON stock_movement(created_at);


-- ============================================================
-- KÉSZLETELLENŐRZÉS KIVÉTEL / ÁTHELYEZÉS ELŐTT
-- ============================================================

CREATE TRIGGER stock_movement_check_out
BEFORE INSERT ON stock_movement
WHEN NEW.movement_type IN ('OUT', 'TRANSFER')
BEGIN

    SELECT CASE
        WHEN COALESCE(
            (
                SELECT quantity
                FROM item_stock
                WHERE storage_id = NEW.source_storage_id
                  AND item_id = NEW.item_id
            ),
            0
        ) < NEW.quantity

        THEN RAISE(
            ABORT,
            'Nincs elegendo keszlet'
        )
    END;

END;


-- ============================================================
-- BERAKÁS
-- ============================================================

CREATE TRIGGER stock_movement_in
AFTER INSERT ON stock_movement
WHEN NEW.movement_type = 'IN'
BEGIN

    INSERT INTO item_stock (
        storage_id,
        item_id,
        quantity
    )
    VALUES (
        NEW.destination_storage_id,
        NEW.item_id,
        NEW.quantity
    )
    ON CONFLICT(storage_id, item_id)
    DO UPDATE SET
        quantity = quantity + NEW.quantity;

END;


-- ============================================================
-- KIVÉTEL
-- ============================================================

CREATE TRIGGER stock_movement_out
AFTER INSERT ON stock_movement
WHEN NEW.movement_type = 'OUT'
BEGIN

    UPDATE item_stock
    SET quantity = quantity - NEW.quantity
    WHERE storage_id = NEW.source_storage_id
      AND item_id = NEW.item_id;

    DELETE FROM item_stock
    WHERE storage_id = NEW.source_storage_id
      AND item_id = NEW.item_id
      AND quantity = 0;

END;


-- ============================================================
-- ÁTHELYEZÉS
-- ============================================================

CREATE TRIGGER stock_movement_transfer
AFTER INSERT ON stock_movement
WHEN NEW.movement_type = 'TRANSFER'
BEGIN

    -- Forrásból kivesszük
    UPDATE item_stock
    SET quantity = quantity - NEW.quantity
    WHERE storage_id = NEW.source_storage_id
      AND item_id = NEW.item_id;

    -- Ha elfogyott, töröljük a készletsort
    DELETE FROM item_stock
    WHERE storage_id = NEW.source_storage_id
      AND item_id = NEW.item_id
      AND quantity = 0;

    -- Célhoz hozzáadjuk
    INSERT INTO item_stock (
        storage_id,
        item_id,
        quantity
    )
    VALUES (
        NEW.destination_storage_id,
        NEW.item_id,
        NEW.quantity
    )
    ON CONFLICT(storage_id, item_id)
    DO UPDATE SET
        quantity = quantity + NEW.quantity;

END;


-- ============================================================
-- LEKÉRDEZÉSEK
-- ============================================================


-- ------------------------------------------------------------
-- 1. Minden anyag teljes készlete
-- ------------------------------------------------------------

-- SELECT
--     m.id,
--     m.name,
--     COALESCE(SUM(ms.quantity), 0) AS total_quantity
-- FROM item AS m
-- LEFT JOIN item_stock AS ms
--     ON ms.item_id = m.id
-- GROUP BY
--     m.id,
--     m.name
-- ORDER BY
--     m.name;


-- ------------------------------------------------------------
-- 2. Egy anyag melyik tárolóban van és mennyi
-- ------------------------------------------------------------

-- SELECT
--     s.id AS storage_id,
--     s.name AS storage_name,
--     ms.quantity
-- FROM item_stock AS ms
-- JOIN storage AS s
--     ON s.id = ms.storage_id
-- WHERE ms.item_id = 1
-- ORDER BY s.name;


-- ------------------------------------------------------------
-- 3. Anyag + tároló + tárolónkénti mennyiség + összes mennyiség
-- ------------------------------------------------------------

-- SELECT
--     m.name AS item,
--     s.name AS storage,
--     ms.quantity,
--     (
--         SELECT SUM(ms2.quantity)
--         FROM item_stock AS ms2
--         WHERE ms2.item_id = m.id
--     ) AS total_quantity
-- FROM item_stock AS ms
-- JOIN item AS m
--     ON m.id = ms.item_id
-- JOIN storage AS s
--     ON s.id = ms.storage_id
-- ORDER BY
--     m.name,
--     s.name;


-- ------------------------------------------------------------
-- 4. Teljes tárolóhierarchia
-- ------------------------------------------------------------

-- WITH RECURSIVE storage_tree AS (
--
--     SELECT
--         id,
--         parent_id,
--         name,
--         name AS path
--     FROM storage
--     WHERE parent_id IS NULL
--
--     UNION ALL
--
--     SELECT
--         s.id,
--         s.parent_id,
--         s.name,
--         st.path || ' / ' || s.name
--     FROM storage AS s
--     JOIN storage_tree AS st
--         ON s.parent_id = st.id
-- )
--
-- SELECT
--     id,
--     name,
--     path
-- FROM storage_tree
-- ORDER BY path;


-- ------------------------------------------------------------
-- 5. Egy tároló közvetlen tartalma
-- ------------------------------------------------------------

-- SELECT
--     s.name AS storage,
--     m.name AS item,
--     ms.quantity
-- FROM item_stock AS ms
-- JOIN storage AS s
--     ON s.id = ms.storage_id
-- JOIN item AS m
--     ON m.id = ms.item_id
-- WHERE s.id = 3
-- ORDER BY m.name;


-- ------------------------------------------------------------
-- 6. Egy tároló teljes tartalma az al-tárolókkal együtt
-- ------------------------------------------------------------

-- WITH RECURSIVE children AS (
--
--     SELECT id
--     FROM storage
--     WHERE id = 1
--
--     UNION ALL
--
--     SELECT s.id
--     FROM storage AS s
--     JOIN children AS c
--         ON s.parent_id = c.id
-- )
--
-- SELECT
--     m.name AS item,
--     SUM(ms.quantity) AS quantity
-- FROM item_stock AS ms
-- JOIN item AS m
--     ON m.id = ms.item_id
-- WHERE ms.storage_id IN (
--     SELECT id FROM children
-- )
-- GROUP BY
--     m.id,
--     m.name
-- ORDER BY
--     m.name;


-- ============================================================
-- PÉLDA KÉSZLETMŰVELETEK
-- ============================================================

-- ------------------------------------------------------------
-- Anyag berakása
-- 50 db, item_id=1, storage_id=12
-- ------------------------------------------------------------

-- INSERT INTO stock_movement (
--     item_id,
--     movement_type,
--     destination_storage_id,
--     quantity,
--     note
-- )
-- VALUES (
--     1,
--     'IN',
--     12,
--     50,
--     'Új szállítmány'
-- );


-- ------------------------------------------------------------
-- Anyag kivétele
-- 20 db, item_id=1, storage_id=12
-- ------------------------------------------------------------

-- INSERT INTO stock_movement (
--     item_id,
--     movement_type,
--     source_storage_id,
--     quantity,
--     note
-- )
-- VALUES (
--     1,
--     'OUT',
--     12,
--     20,
--     'Felhasználás'
-- );


-- ------------------------------------------------------------
-- Anyag áthelyezése
-- 15 db, storage 12 -> storage 18
-- ------------------------------------------------------------

-- INSERT INTO stock_movement (
--     item_id,
--     movement_type,
--     source_storage_id,
--     destination_storage_id,
--     quantity,
--     note
-- )
-- VALUES (
--     1,
--     'TRANSFER',
--     12,
--     18,
--     15,
--     'Átrendezés'
-- );
