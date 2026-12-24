/**
 * Accessibility Module
 * Keeps the keyboard inside an open dialog, moves between tabs with the arrow
 * keys, and follows the system's reduced-motion setting.
 */

class AccessibilityManager {
  constructor() {
    this._focusTrapStack = []; // Stack of trapped modals
    this.init();
  }

  init() {
    this._setupFocusTrapping();
    this._setupReducedMotion();
    this._setupKeyboardNavigation();
  }

  // ==================== Focus Trapping ====================

  /**
   * Set up focus trapping for modals.
   * Listens for modal open/close and traps focus within.
   */
  _setupFocusTrapping() {
    // Observe modal visibility changes. A modal is "open" when it has the
    // .open class or aria-hidden="false". We trap on open and release on close
    // for BOTH class- and aria-driven modals (the old code never released
    // class-based modals like the board/port picker, and re-trapped on every
    // class mutation — leaking duplicate keydown handlers).
    const syncTrap = (el) => {
      if (!el || el.getAttribute('role') !== 'dialog') return;
      const isOpen = el.classList.contains('open') || el.getAttribute('aria-hidden') === 'false';
      if (isOpen) this.trapFocus(el);
      else this.releaseFocus(el);
    };

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'attributes') {
          syncTrap(mutation.target);
        }
      }
    });

    // Observe all dialog elements
    document.querySelectorAll('[role="dialog"]').forEach(dialog => {
      observer.observe(dialog, { attributes: true, attributeFilter: ['aria-hidden', 'class', 'style'] });
    });
  }

  /**
   * Trap focus within a modal element.
   */
  trapFocus(modal) {
    // Idempotent: don't re-bind if this modal is already trapped (prevents
    // stacking duplicate keydown listeners on repeated mutations).
    if (modal._trapped) return;

    const focusableSelectors = [
      'a[href]', 'button:not([disabled])', 'input:not([disabled])',
      'select:not([disabled])', 'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])'
    ].join(',');

    const focusableElements = modal.querySelectorAll(focusableSelectors);
    if (focusableElements.length === 0) return;

    modal._trapped = true;

    const first = focusableElements[0];
    const last = focusableElements[focusableElements.length - 1];

    // Store the element that had focus before the modal opened
    const previousFocus = document.activeElement;

    const trapHandler = (e) => {
      if (e.key !== 'Tab') return;

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    modal._trapHandler = trapHandler;
    modal._previousFocus = previousFocus;
    modal.addEventListener('keydown', trapHandler);

    this._focusTrapStack.push(modal);

    // Focus the first focusable element
    requestAnimationFrame(() => first.focus());
  }

  /**
   * Release focus trap from a modal.
   */
  releaseFocus(modal) {
    if (!modal._trapped) return;
    modal._trapped = false;
    if (modal._trapHandler) {
      modal.removeEventListener('keydown', modal._trapHandler);
      modal._trapHandler = null;
    }

    // Restore focus to the element that was focused before
    if (modal._previousFocus && typeof modal._previousFocus.focus === 'function') {
      modal._previousFocus.focus();
      modal._previousFocus = null;
    }

    this._focusTrapStack = this._focusTrapStack.filter(m => m !== modal);
  }

  // ==================== Reduced Motion ====================

  _setupReducedMotion() {
    const updateMotion = () => {
      const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.documentElement.setAttribute('data-reduced-motion', prefersReduced ? 'true' : 'false');

      if (prefersReduced) {
        document.documentElement.style.setProperty('--transition-speed', '0s');
        document.documentElement.style.setProperty('--animation-speed', '0s');
      } else {
        document.documentElement.style.removeProperty('--transition-speed');
        document.documentElement.style.removeProperty('--animation-speed');
      }
    };

    updateMotion();
    window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', updateMotion);
  }

  // ==================== Keyboard Navigation ====================

  _setupKeyboardNavigation() {
    // Arrow key navigation within tablists
    document.addEventListener('keydown', (e) => {
      const target = e.target;
      if (!(target instanceof Element) || target.getAttribute('role') !== 'tab') return;

      const tablist = target.closest('[role="tablist"]');
      if (!tablist) return;

      const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
      const currentIndex = tabs.indexOf(target);
      if (currentIndex === -1) return;

      const isVertical = tablist.getAttribute('aria-orientation') === 'vertical';
      const prevKey = isVertical ? 'ArrowUp' : 'ArrowLeft';
      const nextKey = isVertical ? 'ArrowDown' : 'ArrowRight';

      let newIndex = -1;
      if (e.key === nextKey) {
        newIndex = (currentIndex + 1) % tabs.length;
      } else if (e.key === prevKey) {
        newIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      } else if (e.key === 'Home') {
        newIndex = 0;
      } else if (e.key === 'End') {
        newIndex = tabs.length - 1;
      }

      if (newIndex !== -1) {
        e.preventDefault();
        tabs[newIndex].focus();
        tabs[newIndex].click();
      }
    });
  }
}

// Create global instance
window.a11y = new AccessibilityManager();

// Export for module use
if (typeof module !== 'undefined' && module.exports) {
  module.exports = AccessibilityManager;
}
