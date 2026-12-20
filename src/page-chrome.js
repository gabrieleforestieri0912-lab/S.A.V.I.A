/* S.A.V.I.A — cornice delle pagine secondarie: la colonna di icone apre le
   altre pagine (il nucleo resta nella sua finestra), i pulsanti della
   finestra funzionano anche dove shared.js non è caricato. */
(function () {
  function open(page) {
    if (window.saviaOpen) return window.saviaOpen(page);
    if (window.electronAPI && window.electronAPI.openToolPage) return window.electronAPI.openToolPage(page);
    window.location.href = page;
  }

  function wire() {
    var here = document.body.getAttribute('data-page');
    document.querySelectorAll('[data-open]').forEach(function (el) {
      var page = el.getAttribute('data-open');
      if (page === here) { el.classList.add('active'); el.setAttribute('aria-current', 'page'); }
      el.addEventListener('click', function () { if (page !== here) open(page); });
    });
    var api = window.electronAPI || {};
    var wired = document.body.hasAttribute('data-own-window-buttons');
    if (!wired && typeof window.playAudio !== 'function') {
      var min = document.getElementById('btn-minimize');
      var max = document.getElementById('btn-maximize');
      var close = document.getElementById('btn-close');
      if (min) min.addEventListener('click', function () { (api.windowMinimize || api.minimize || function () {})(); });
      if (max) max.addEventListener('click', function () { (api.windowMaximize || api.maximize || function () {})(); });
      if (close) close.addEventListener('click', function () { (api.windowClose || api.close || function () {})(); });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
