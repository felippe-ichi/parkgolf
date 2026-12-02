/* Preenche nas páginas o responsável e o contato definidos no config.js */
(function () {
  var c = window.PG_CONFIG || {};
  var textos = { responsavel: c.responsavel || "[nome do responsável, definido no config.js]", contato: c.contato || "[e-mail de contato, definido no config.js]" };
  document.querySelectorAll("[data-cfg]").forEach(function (el) {
    var k = el.getAttribute("data-cfg"); var v = c[k];
    if (k === "contato" && v) { var a = document.createElement("a"); a.href = "mailto:" + v; a.textContent = v; el.appendChild(a); }
    else { el.textContent = textos[k]; if (!v) el.className = "vazio"; }
  });
})();
