export default async function main() {
    console.log('Rendering main page');
    try {
        const response = await fetch('/pages/main');
        const html = await response.text();
        return html;
    } catch (error) {
        console.error('Error fetching main page:', error);
        return '<h1>Error</h1><p>Failed to load main page.</p>';
    }
}