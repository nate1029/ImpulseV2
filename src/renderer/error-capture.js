// Every uncaught error is written to the log file, which a problem report includes.
function setupErrorCapture() {
    const report = (message, source, stack) => {
        const text = String(message || 'Unknown error');
        window.electronAPI?.app?.logError?.({ message: text, source, stack });
    };
    window.addEventListener('error', (e) => {
        // Resource load errors (img/script) have no message; ignore them here.
        if (!e.message) return;
        // Chromium reports this when a ResizeObserver callback causes another
        // resize; it is informational and the next frame catches up.
        if (/ResizeObserver loop/.test(e.message)) return;
        report(e.message, `${e.filename || ''}:${e.lineno || 0}`, e.error?.stack);
    });
    window.addEventListener('unhandledrejection', (e) => {
        const reason = e.reason;
        report(reason?.message || reason, 'promise', reason?.stack);
    });
}

setupErrorCapture();
