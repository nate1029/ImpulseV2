// The running board and the parts shelf, ready to drop into any page. They take
// their colours, corners and fonts from the page's --v-* tokens.
import '../styles/bench.css'

const HTML = `
<div class="app" id="app">
  <div class="chat">
    <div class="thread" id="thread" aria-live="polite"></div>
    <div class="launch" role="group" aria-labelledby="launch-label">
      <div class="label launch-label" id="launch-label">Pick an idea</div>
      <button type="button" class="launch-row" data-scene="fade" aria-pressed="true"><span class="led"></span>Fade an LED with a potentiometer</button>
      <button type="button" class="launch-row" data-scene="servo" aria-pressed="false"><span class="led"></span>Point a servo with a knob</button>
      <button type="button" class="launch-row" data-scene="blink" aria-pressed="false"><span class="led"></span>Blink the onboard LED and log it</button>
    </div>
  </div>
  <div class="bench">
    <div class="bench-head">
      <div class="tabs" role="tablist" aria-label="Bench">
        <button type="button" role="tab" id="tab-sim" aria-controls="pane-sim" aria-selected="true"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><circle cx="8.5" cy="10.5" r="1.6"/><path d="M12.5 9.5h4M12.5 12h2.5"/></svg>Simulator</button>
        <button type="button" role="tab" id="tab-serial" aria-controls="pane-serial" aria-selected="false" tabindex="-1"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/></svg>Serial</button>
        <button type="button" role="tab" id="tab-code" aria-controls="pane-code" aria-selected="false" tabindex="-1"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/></svg>Code</button>
      </div>
      <span class="bench-status"><span class="led" id="simLed"></span><span id="simStatus">Off</span></span>
    </div>
    <div class="bench-body">
      <div class="pane pane-sim" role="tabpanel" id="pane-sim" aria-labelledby="tab-sim"><div class="board" id="board"></div></div>
      <div class="pane pane-serial" role="tabpanel" id="pane-serial" aria-labelledby="tab-serial" tabindex="0" hidden></div>
      <div class="pane pane-code" role="tabpanel" id="pane-code" aria-labelledby="tab-code" tabindex="0" hidden></div>
    </div>
    <div class="bench-foot">
      <label class="knob" id="knob"><span>Turn the knob</span><input type="range" id="knobInput" min="0" max="1023" step="1" value="380" /></label>
      <output class="readout" id="readout" for="knobInput"></output>
    </div>
  </div>
</div>`

/** Runs `load` when `el` is about to come into view. */
export function near(el: Element, load: () => unknown) {
  new IntersectionObserver(([entry], io) => {
    if (!entry.isIntersecting) return
    io.disconnect()
    load()
  }, { rootMargin: '400px' }).observe(el)
}

export function mountBench(host: HTMLElement) {
  host.innerHTML = HTML
  near(host, async () => (await import('../demo/demo')).start())
}

export function mountShelf(host: HTMLElement) {
  host.classList.add('shelf')
  near(host, async () => (await import('../demo/shelf')).fillShelf(host))
}
