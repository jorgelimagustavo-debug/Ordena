/* Posto Campos — interações (sem dependências) */
(() => {
  "use strict";

  const doc = document.documentElement;
  doc.classList.add("js");

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- Horários (fonte única) ----------
     Dia da semana: 0 = domingo … 6 = sábado. Horas em minutos desde 00h.
     Feriados nacionais usam o horário de domingo. Feriados municipais/estaduais
     não são detectados (acrescente em EXTRA_HOLIDAYS no formato "MM-DD"). */
  const HOURS = {
    0: [6 * 60, 20 * 60],
    1: [6 * 60, 21 * 60], 2: [6 * 60, 21 * 60], 3: [6 * 60, 21 * 60],
    4: [6 * 60, 21 * 60], 5: [6 * 60, 21 * 60], 6: [6 * 60, 21 * 60],
  };
  const FIXED_HOLIDAYS = ["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25"];
  const EXTRA_HOLIDAYS = [];
  const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}h`;
  const pad = (n) => String(n).padStart(2, "0");

  function easter(y) {
    // Algoritmo de Meeus/Jones/Butcher (calendário gregoriano).
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return Date.UTC(y, month - 1, day);
  }
  function isHoliday(y, m, d) {
    const key = `${pad(m)}-${pad(d)}`;
    if (FIXED_HOLIDAYS.includes(key) || EXTRA_HOLIDAYS.includes(key)) return true;
    const goodFriday = new Date(easter(y) - 2 * 864e5);
    return goodFriday.getUTCMonth() + 1 === m && goodFriday.getUTCDate() === d;
  }

  function nowInBrazil(date) {
    // Horário de Brasília, independente do fuso do visitante.
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Sao_Paulo", weekday: "short", year: "numeric", month: "numeric", day: "numeric",
      hour: "numeric", minute: "numeric", hourCycle: "h23",
    }).formatToParts(date);
    const get = (t) => parts.find((p) => p.type === t)?.value;
    const y = Number(get("year")), m = Number(get("month")), d = Number(get("day"));
    return {
      day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")),
      minutes: Number(get("hour")) * 60 + Number(get("minute")),
      holiday: isHoliday(y, m, d),
      tomorrowHoliday: (() => { const t = new Date(Date.UTC(y, m - 1, d + 1)); return isHoliday(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); })(),
    };
  }
  const hoursFor = (day, holiday) => HOURS[holiday ? 0 : day];

  function updateStatus() {
    let state, text, scheduleDay;
    try {
      // window.__POSTO_NOW__ permite simular data/hora nos testes automáticos.
      const now = nowInBrazil(window.__POSTO_NOW__ ? new Date(window.__POSTO_NOW__) : new Date());
      scheduleDay = now.holiday ? 0 : now.day;
      const [open, close] = hoursFor(now.day, now.holiday);
      const prefix = now.holiday ? "Feriado · " : "";
      if (now.minutes >= open && now.minutes < close) {
        const left = close - now.minutes;
        state = left <= 60 ? "soon" : "open";
        text = left <= 60 ? `${prefix}Aberto · fecha em ${left} min` : `${prefix}Aberto agora · fecha às ${fmt(close)}`;
      } else {
        state = "closed";
        const opensToday = now.minutes < open;
        const nextOpen = opensToday ? open : hoursFor((now.day + 1) % 7, now.tomorrowHoliday)[0];
        text = `Fechado agora · abre ${opensToday ? "hoje" : "amanhã"} às ${fmt(nextOpen)}`;
      }
      document.querySelectorAll("[data-today-hours]").forEach((el) => { el.textContent = `${fmt(open)} – ${fmt(close)}`; });
      document.querySelectorAll(".hours [data-days]").forEach((row) => {
        row.classList.toggle("is-today", row.dataset.days.split(",").map(Number).includes(scheduleDay));
      });
    } catch (_) {
      return; // Mantém o texto estático do HTML.
    }
    document.querySelectorAll("[data-status]").forEach((el) => { el.dataset.state = state; });
    document.querySelectorAll("[data-status-text]").forEach((el) => { el.textContent = text; });
  }
  updateStatus();
  setInterval(updateStatus, 30 * 1000);

  /* ---------- Ano no rodapé ---------- */
  document.querySelectorAll("[data-year]").forEach((el) => { el.textContent = new Date().getFullYear(); });

  /* ---------- Header: fundo ao rolar ---------- */
  const header = document.querySelector("[data-header]");
  const waFloat = document.querySelector("[data-wa-float]");
  const hero = document.querySelector(".hero");
  const contact = document.getElementById("contato");
  let contactVisible = false;

  let heroHeight = hero ? hero.offsetHeight : 600;
  window.addEventListener("resize", () => { heroHeight = hero ? hero.offsetHeight : 600; }, { passive: true });

  function onScroll() {
    const y = window.scrollY;
    header?.classList.toggle("is-solid", y > 24);
    const pastHero = y > heroHeight * 0.6;
    waFloat?.classList.toggle("is-visible", pastHero && !contactVisible);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  if (contact && "IntersectionObserver" in window) {
    new IntersectionObserver(([entry]) => { contactVisible = entry.isIntersecting; onScroll(); }, { threshold: 0.25 }).observe(contact);
  }

  /* ---------- Menu mobile ---------- */
  const burger = document.querySelector("[data-burger]");
  const menu = document.querySelector("[data-menu]");
  const desktopNav = window.matchMedia("(min-width: 1080px)");

  function setMenu(open) {
    if (!burger || !menu) return;
    burger.setAttribute("aria-expanded", String(open));
    burger.setAttribute("aria-label", open ? "Fechar menu" : "Abrir menu");
    menu.classList.toggle("is-open", open);
    header?.classList.toggle("is-open", open);
    document.body.classList.toggle("menu-open", open);
    if (open) menu.querySelector("a")?.focus({ preventScroll: true });
  }
  burger?.addEventListener("click", () => setMenu(burger.getAttribute("aria-expanded") !== "true"));
  // Mantém o foco dentro do menu aberto (botão de fechar + itens do menu).
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || burger?.getAttribute("aria-expanded") !== "true") return;
    const items = [burger, ...menu.querySelectorAll("a")].filter((el) => el.offsetParent !== null);
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    const next = i === -1 ? 0 : (i + (e.shiftKey ? -1 : 1) + items.length) % items.length;
    items[next].focus();
  });
  menu?.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => setMenu(false)));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && burger?.getAttribute("aria-expanded") === "true") { setMenu(false); burger.focus(); }
  });
  desktopNav.addEventListener?.("change", (e) => { if (e.matches) setMenu(false); });

  /* ---------- Link ativo na navegação ---------- */
  const navLinks = [...document.querySelectorAll(".nav-list a")];
  const sections = navLinks.map((a) => document.querySelector(a.getAttribute("href"))).filter(Boolean);
  if ("IntersectionObserver" in window && sections.length) {
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        navLinks.forEach((a) => {
          const active = a.getAttribute("href") === `#${entry.target.id}`;
          a.classList.toggle("is-active", active);
          if (active) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
        });
      });
    }, { rootMargin: "-45% 0px -50% 0px" });
    sections.forEach((s) => spy.observe(s));
  }

  /* ---------- Entrada suave ---------- */
  const reveals = document.querySelectorAll(".reveal");
  if (reduceMotion || !("IntersectionObserver" in window)) {
    reveals.forEach((el) => el.classList.add("is-in"));
  } else {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        // Pequeno escalonamento entre irmãos visíveis ao mesmo tempo.
        const siblings = [...el.parentElement.children].filter((c) => c.classList.contains("reveal"));
        el.style.transitionDelay = `${Math.min(siblings.indexOf(el), 5) * 70}ms`;
        el.classList.add("is-in");
        io.unobserve(el);
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    reveals.forEach((el) => io.observe(el));
  }

  /* ---------- Vídeos com pôster e botão de play ---------- */
  document.querySelectorAll("[data-video]").forEach((card) => {
    const video = card.querySelector("video");
    const play = card.querySelector(".video-play");
    if (!video || !play) return;
    play.addEventListener("click", () => {
      document.querySelectorAll("[data-video] video").forEach((v) => { if (v !== video) v.pause(); });
      video.controls = true;
      video.play().catch(() => {});
      video.focus({ preventScroll: true });
    });
    video.addEventListener("play", () => card.classList.add("is-playing"));
    video.addEventListener("ended", () => { card.classList.remove("is-playing"); video.controls = false; });
  });

  /* ---------- Medição de cliques (Vercel Web Analytics) ----------
     Cada link com data-track gera um evento. Sem o script da Vercel
     (ex.: rodando localmente) os eventos ficam só na fila, sem erro. */
  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
  const trackName = (id) =>
    id.startsWith("wa-") ? "WhatsApp" :
    id.startsWith("instagram") ? "Instagram" :
    id === "tel" ? "Telefone" :
    id === "google-reviews" ? "Avaliações Google" : "Rota";
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-track]");
    if (!el) return;
    try { window.va("event", { name: trackName(el.dataset.track), data: { local: el.dataset.track } }); } catch (_) {}
  }, { capture: true });

  /* ---------- Copiar endereço ---------- */
  document.querySelectorAll("[data-copy]").forEach((btn) => {
    const label = btn.querySelector("[data-copy-label]");
    const original = label?.textContent;
    let timer;
    btn.addEventListener("click", async () => {
      const value = btn.dataset.copy;
      let done = false;
      try { await navigator.clipboard.writeText(value); done = true; } catch (_) {
        // Alternativa para navegadores sem a API de área de transferência.
        const ta = document.createElement("textarea");
        ta.value = value; ta.setAttribute("readonly", ""); ta.className = "sr-only";
        document.body.appendChild(ta); ta.select();
        try { done = document.execCommand("copy"); } catch (_) { done = false; }
        ta.remove();
      }
      if (label) label.textContent = done ? "Endereço copiado" : "Não foi possível copiar";
      btn.classList.toggle("is-done", done);
      clearTimeout(timer);
      timer = setTimeout(() => { if (label) label.textContent = original; btn.classList.remove("is-done"); }, 2400);
    });
  });
})();
