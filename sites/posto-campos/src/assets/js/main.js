/* Posto Campos — interações (sem dependências) */
(() => {
  "use strict";

  const doc = document.documentElement;
  doc.classList.add("js");

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- Horários (fonte única) ----------
     Dia da semana: 0 = domingo … 6 = sábado. Horas em minutos desde 00h.
     Feriados seguem o horário de domingo, mas não são detectados automaticamente. */
  const HOURS = {
    0: [6 * 60, 20 * 60],
    1: [6 * 60, 21 * 60], 2: [6 * 60, 21 * 60], 3: [6 * 60, 21 * 60],
    4: [6 * 60, 21 * 60], 5: [6 * 60, 21 * 60], 6: [6 * 60, 21 * 60],
  };
  const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}h`;

  function nowInBrazil() {
    // Horário de Brasília, independente do fuso do visitante.
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Sao_Paulo", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23",
    }).formatToParts(new Date());
    const get = (t) => parts.find((p) => p.type === t)?.value;
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
    return { day, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
  }

  function updateStatus() {
    let state, text, day;
    try {
      const now = nowInBrazil();
      day = now.day;
      const [open, close] = HOURS[day];
      if (now.minutes >= open && now.minutes < close) {
        state = "open";
        text = `Aberto agora · fecha às ${fmt(close)}`;
      } else {
        state = "closed";
        const opensToday = now.minutes < open;
        text = `Fechado agora · abre ${opensToday ? "hoje" : "amanhã"} às ${fmt(opensToday ? open : HOURS[(day + 1) % 7][0])}`;
      }
      const [o, c] = HOURS[day];
      document.querySelectorAll("[data-today-hours]").forEach((el) => { el.textContent = `${fmt(o)} – ${fmt(c)}`; });
      document.querySelectorAll(".hours [data-days]").forEach((row) => {
        row.classList.toggle("is-today", row.dataset.days.split(",").map(Number).includes(day));
      });
    } catch (_) {
      return; // Mantém o texto estático do HTML.
    }
    document.querySelectorAll("[data-status]").forEach((el) => { el.dataset.state = state; });
    document.querySelectorAll("[data-status-text]").forEach((el) => { el.textContent = text; });
  }
  updateStatus();
  setInterval(updateStatus, 60 * 1000);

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
})();
