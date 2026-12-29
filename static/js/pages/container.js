// Lekéri és visszaadja az új tároló oldal HTML-tartalmát.
export default async function container() {
    console.log('Rendering container page');
    try {
        const response = await fetch('/pages/new_container');
        const html = await response.text();
        return html;
    } catch (error) {
        console.error('Error fetching container page:', error);
        return '<h1>Error</h1><p>Failed to load container page.</p>';
    }
}
