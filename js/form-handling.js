// Form submission handler for the static template (newsletter and contact forms).
// A static site has nowhere to send a form by itself, so success is only reported when a form
// endpoint is configured (MOVEES_CONFIG.forms.endpoint, an https URL such as a Formspree form)
// and that endpoint answered with a 2xx status. Otherwise the visitor is told the form is not connected.
document.addEventListener('DOMContentLoaded', function () {
  var cfg = (window.MOVEES_CONFIG && window.MOVEES_CONFIG.forms) || {};
  var endpoint = typeof cfg.endpoint === 'string' && /^https:\/\//i.test(cfg.endpoint) ? cfg.endpoint : '';
  var NOT_CONNECTED = 'This form is not connected to a service yet, so nothing was sent. Please try again later.';
  var FAILED = 'Something went wrong while sending the form. Please try again.';

  document.querySelectorAll('form').forEach(function (form) {
    // Movees search/filter forms handle their own submit.
    if (form.hasAttribute('data-movees-form')) return;
    var busy = false;

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (busy) return;
      var parent = form.closest('.w-form') || form.parentElement;
      var successBlock = parent ? parent.querySelector('.w-form-done') : null;
      var failBlock = parent ? parent.querySelector('.w-form-fail') : null;

      function fail(message) {
        if (successBlock) successBlock.style.display = 'none';
        if (failBlock) {
          var text = failBlock.querySelector('div') || failBlock;
          text.textContent = message;
          failBlock.style.display = 'block';
          failBlock.setAttribute('role', 'alert');
        }
      }
      function done() {
        form.style.display = 'none';
        if (failBlock) failBlock.style.display = 'none';
        if (successBlock) {
          successBlock.style.display = 'block';
          successBlock.style.opacity = '1';
        }
      }

      if (!endpoint) { fail(NOT_CONNECTED); return; }

      busy = true;
      var ctl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { ctl.abort(); }, 12000) : null;
      fetch(endpoint, {
        method: 'POST',
        body: new FormData(form),
        headers: { Accept: 'application/json' },
        signal: ctl ? ctl.signal : undefined
      }).then(function (res) {
        if (res.ok) done(); else fail(FAILED);
      }, function () {
        fail(FAILED);
      }).then(function () {
        busy = false;
        if (timer) clearTimeout(timer);
      });
    });
  });
});
