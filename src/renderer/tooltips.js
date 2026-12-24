// Shortcuts are native menu accelerators (CmdOrCtrl): on a Mac they read ⌘ and ⇧.
const TOOLTIP_MAC = /Mac/i.test(navigator.platform || navigator.userAgent);
function macKeys(text) {
  if (!TOOLTIP_MAC || typeof text !== 'string') return text;
  return text.replace(/Ctrl\+Shift\+/g, '⇧⌘').replace(/Ctrl\+/g, '⌘');
}

/**
 * Tooltip System
 * Provides contextual help and information
 */

class TooltipManager {
  constructor() {
    this.activeTooltip = null;
    this.currentElement = null;
    this.showDelay = 800; // ms
    this.hideDelay = 200; // ms
    this.showTimer = null;
    this.hideTimer = null;
    this.init();
  }

  init() {
    // Create tooltip element
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'tooltip';
    this.tooltip.style.display = 'none';
    document.body.appendChild(this.tooltip);

    // Set up event listeners
    this.setupEventListeners();
    
  }

  setupEventListeners() {
    // Use mouseenter/mouseleave on individual elements instead of document
    // Capture-phase listeners also see the document itself and text nodes,
    // which have no closest(); only elements can carry a tooltip.
    const tooltipHost = (target) => (target instanceof Element ? target.closest('[title], [data-tooltip]') : null);

    document.addEventListener('mouseenter', (e) => {
      const element = tooltipHost(e.target);
      if (element && element !== this.currentElement) {
        this.hide(); // Hide any existing tooltip first
        this.currentElement = element;
        this.scheduleShow(element, e);
      }
    }, true);

    document.addEventListener('mouseleave', (e) => {
      const element = tooltipHost(e.target);
      if (element && element === this.currentElement) {
        this.scheduleHide();
        this.currentElement = null;
      }
    }, true);

    // Only update position if tooltip is visible and we're still over the same element
    document.addEventListener('mousemove', (e) => {
      if (this.activeTooltip && this.currentElement) {
        const elementUnderMouse = tooltipHost(e.target);
        if (elementUnderMouse === this.currentElement) {
          this.updatePosition(e);
        } else {
          // Mouse left the element, hide tooltip
          this.hide();
        }
      }
    });

    // Hide on scroll or window events
    document.addEventListener('scroll', () => this.hide(), true);
    window.addEventListener('resize', () => this.hide());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.hide();
    });

    // Hide tooltip when clicking anywhere
    document.addEventListener('click', () => this.hide());
  }

  scheduleShow(element, event) {
    this.clearTimers();
    
    this.showTimer = setTimeout(() => {
      this.show(element, event);
    }, this.showDelay);
  }

  scheduleHide() {
    this.clearTimers();
    
    this.hideTimer = setTimeout(() => {
      this.hide();
    }, this.hideDelay);
  }

  clearTimers() {
    if (this.showTimer) {
      clearTimeout(this.showTimer);
      this.showTimer = null;
    }
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  show(element, event) {
    const content = this.getTooltipContent(element);
    if (!content) return;

    // Hide any existing tooltip first
    this.hide();

    this.activeTooltip = element;
    this.tooltip.textContent = macKeys(content);
    this.tooltip.style.display = 'block';
    
    // Position tooltip after content is set
    requestAnimationFrame(() => {
      this.updatePosition(event);
      this.tooltip.classList.add('show');
    });
  }

  hide() {
    this.clearTimers();
    
    if (this.activeTooltip) {
      this.tooltip.classList.remove('show');
      
      setTimeout(() => {
        this.tooltip.style.display = 'none';
        this.activeTooltip = null;
        this.currentElement = null;
      }, 200);
    }
  }

  updatePosition(event) {
    if (!this.activeTooltip || !this.tooltip) return;

    // Get fresh dimensions each time
    const tooltipRect = this.tooltip.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    
    let x = event.clientX + 10;
    let y = event.clientY - tooltipRect.height - 10;
    
    // Adjust if tooltip goes off screen
    if (x + tooltipRect.width > viewportWidth - 10) {
      x = event.clientX - tooltipRect.width - 10;
    }
    
    if (y < 10) {
      y = event.clientY + 20;
    }
    
    if (y + tooltipRect.height > viewportHeight - 10) {
      y = viewportHeight - tooltipRect.height - 10;
    }
    
    // Ensure coordinates are valid numbers
    if (!isNaN(x) && !isNaN(y)) {
      this.tooltip.style.left = `${Math.max(0, x)}px`;
      this.tooltip.style.top = `${Math.max(0, y)}px`;
    }
  }

  getTooltipContent(element) {
    // Check for data-tooltip attribute first (plain text only)
    if (element.hasAttribute('data-tooltip')) {
      return element.getAttribute('data-tooltip');
    }
    
    // Fall back to title attribute (plain text). Migrate it into data-tooltip
    // (not data-original-title) so subsequent hovers still find content — and
    // remove the native title to avoid a duplicate browser tooltip.
    if (element.hasAttribute('title')) {
      const title = element.getAttribute('title');
      element.setAttribute('data-tooltip', title);
      element.removeAttribute('title');
      return title;
    }
    
    return null;
  }

}

// Create global instance
window.tooltips = new TooltipManager();

// Export for module use
if (typeof module !== 'undefined' && module.exports) {
  module.exports = TooltipManager;
}