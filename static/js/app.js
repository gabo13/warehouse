import router from './router.js';

// Kezeli a data-link hivatkozásokat kliensoldali navigációként.
document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-link]');
    if (!link) return;
    event.preventDefault();
    history.pushState(null, '', link.href);
    router();
});

// Az előzmények vissza- és előrelépésekor újrarendereli az aktuális oldalt.
window.addEventListener('popstate', router);

// Betölti az oldal útvonalának megfelelő nézetet induláskor.
router();
