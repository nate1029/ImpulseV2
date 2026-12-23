// Runs before anything renders: the saved theme, so a light-theme start never flashes dark.
try {
    document.documentElement.dataset.theme = localStorage.getItem('arduino-ide-theme') === 'light' ? 'light' : 'dark';
} catch { /* no storage: the default theme */ }
