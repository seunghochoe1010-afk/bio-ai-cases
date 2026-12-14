(function () {
  const app = document.getElementById("app");
  const ALLOWED = new Set([
    "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD",
    "COLGROUP", "COL", "UL", "OL", "LI", "STRONG", "EM", "BR", "P", "SPAN",
  ]);

  let topics = null;
  let cases = [];
  let worksheetFiles = [];
  let caseCache = new Map();
  let searchQuery = "";
  let renderCause = "route";
  let stamp = 0;

  function loadJSON(relativePath) {
    return fetch(new URL(relativePath, document.baseURI)).then((response) => {
      if (!response.ok) throw new Error(relativePath);
      return response.json();
    });
  }

  function esc(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function inline(raw) {
    const unescaped = String(raw).replace(/\\([\\`*_{}\[\]()#+\-.!<>])/g, "$1");
    return esc(unescaped).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  }

  function sanitizeTable(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const table = doc.querySelector("table");
    if (!table) return "";
    const elements = [];
    const walker = doc.createTreeWalker(table, NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) elements.push(walker.currentNode);
    elements.forEach((el) => {
      if (!el.parentNode) return;
      if (!ALLOWED.has(el.tagName)) {
        el.replaceWith(...el.childNodes);
        return;
      }
      [...el.attributes].forEach((attr) => {
        const name = attr.name.toLowerCase();
        if ((name === "colspan" || name === "rowspan") && /^\d+$/.test(attr.value)) return;
        if (name === "style" && (el.tagName === "COL" || el.tagName === "TD" || el.tagName === "TH")) {
          const match = attr.value.trim().match(/^width:\s*(\d+(?:\.\d+)?)%$/i);
          if (match) {
            el.setAttribute("style", `width:${match[1]}%`);
            return;
          }
        }
        el.removeAttribute(attr.name);
      });
    });
    return table.outerHTML;
  }

  function frameTable(tableHtml) {
    const doc = new DOMParser().parseFromString(tableHtml, "text/html");
    const table = doc.querySelector("table");
    if (!table) return "";
    const columns = table.rows[0] ? table.rows[0].cells.length : 0;
    if (columns >= 4) table.classList.add("wide");
    return `<div class="table-scroll">${table.outerHTML}</div>`;
  }

  function isBlockStart(line) {
    const trimmed = line.trim();
    if (trimmed.startsWith("|")) return true;
    if (/^\u0000T\d+\u0000$/.test(trimmed)) return true;
    if (/^#{2,4}\s+/.test(line)) return true;
    if (/^\s*[-*]\s+/.test(line)) return true;
    if (/^\s*\d+\.\s+/.test(line) && !/^\s*\d+\\\./.test(line)) return true;
    return false;
  }

  function renderMarkdownTable(rows) {
    const split = (line) => {
      let value = line.trim();
      if (value.startsWith("|")) value = value.slice(1);
      if (value.endsWith("|")) value = value.slice(0, -1);
      return value.split("|").map((cell) => cell.trim());
    };
    const parsed = rows.map(split);
    const isRule = (cells) => cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
    let header = null;
    let body = parsed;
    if (parsed.length > 1 && isRule(parsed[1])) {
      header = parsed[0];
      body = parsed.slice(2);
    }
    const cells = (tag, row) => row.map((cell) => `<${tag}>${inline(cell)}</${tag}>`).join("");
    const head = header ? `<thead><tr>${cells("th", header)}</tr></thead>` : "";
    const bodyHtml = body
      .filter((row) => !isRule(row))
      .map((row) => `<tr>${cells("td", row)}</tr>`)
      .join("");
    return `<table>${head}<tbody>${bodyHtml}</tbody></table>`;
  }

  function renderMarkdown(markdown) {
    const tables = [];
    const source = String(markdown).replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (html) => {
      tables.push(html);
      return `\n\n\u0000T${tables.length - 1}\u0000\n\n`;
    });
    const lines = source.split("\n");
    let html = "";
    let index = 0;
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) {
        index += 1;
        continue;
      }
      const marker = line.trim().match(/^\u0000T(\d+)\u0000$/);
      if (marker) {
        html += frameTable(sanitizeTable(tables[Number(marker[1])]));
        index += 1;
        continue;
      }
      if (line.trim().startsWith("|")) {
        const block = [];
        while (index < lines.length && lines[index].trim().startsWith("|")) {
          block.push(lines[index]);
          index += 1;
        }
        html += frameTable(renderMarkdownTable(block));
        continue;
      }
      const heading = line.match(/^(#{2,4})\s+(.*)$/);
      if (heading) {
        const level = heading[1].length;
        html += `<h${level}>${inline(heading[2])}</h${level}>`;
        index += 1;
        continue;
      }
      if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
        while (index < lines.length && /^\s*[-*]\s+/.test(lines[index])) {
          items.push(lines[index].replace(/^\s*[-*]\s+/, ""));
          index += 1;
        }
        html += `<ul>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`;
        continue;
      }
      if (/^\s*\d+\.\s+/.test(line) && !/^\s*\d+\\\./.test(line)) {
        const items = [];
        let start = 1;
        while (
          index < lines.length &&
          /^\s*\d+\.\s+/.test(lines[index]) &&
          !/^\s*\d+\\\./.test(lines[index])
        ) {
          const match = lines[index].match(/^\s*(\d+)\.\s+(.*)$/);
          if (!items.length) start = Number(match[1]);
          items.push(match[2]);
          index += 1;
        }
        html += `<ol start="${start}">${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ol>`;
        continue;
      }
      const paragraph = [];
      while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
        paragraph.push(lines[index].replace(/[ \t]+$/, ""));
        index += 1;
      }
      const joined = paragraph.join("\n");
      const answer = joined.match(/^\(답 쓰는 줄 (\d+)줄\)$/);
      if (answer) {
        const count = Number(answer[1]);
        const rules = Array.from({ length: count }, () => "<span></span>").join("");
        html += `<p class="answer-note">${inline(joined)}</p><div class="answer-lines" aria-hidden="true">${rules}</div>`;
      } else {
        html += `<p>${paragraph.map((part) => inline(part)).join("<br>")}</p>`;
      }
    }
    return html;
  }

  function subjects() {
    if (Array.isArray(topics.subjects) && topics.subjects.length) return topics.subjects;
    return [{ id: "biology", name: "생명과학" }];
  }

  function subjectHref(unitId) {
    const subject = subjects()[0];
    return unitId ? `#/subject/${subject.id}/${unitId}` : `#/subject/${subject.id}`;
  }

  function allActivities() {
    return topics.units.flatMap((unit) => unit.activities.map((activity) => ({ ...activity, unit })));
  }

  function findActivity(id) {
    return allActivities().find((activity) => activity.id === id) || null;
  }

  function casesFor(activityId) {
    return cases.filter((item) => item.activityId === activityId);
  }

  function parseRoute() {
    const hash = (location.hash || "#/").replace(/^#/, "");
    const parts = hash.split("/").filter(Boolean);
    if (parts[0] === "subject" && parts[1]) return { name: "subject", id: parts[1], unit: parts[2] || "" };
    if (parts[0] === "activity" && parts[1]) return { name: "activity", id: parts[1] };
    if (parts[0] === "case" && parts[1]) {
      const menu = parts[2] ? Number(parts[2]) : 1;
      return { name: "case", id: parts[1], menu: Number.isInteger(menu) ? menu : 1 };
    }
    return { name: "home" };
  }

  function siteTitle() {
    return topics.title || "과학 사례집";
  }

  function header() {
    const subjectLinks = subjects().map((subject) => `<a href="#/subject/${esc(subject.id)}">${esc(subject.name)}</a>`).join("");
    return `<header class="topbar"><div class="topbar-inner"><a class="brand" href="#/">${esc(siteTitle())}</a><nav class="topnav" aria-label="교과">${subjectLinks}</nav></div></header>`;
  }

  function footer() {
    return `<footer class="site-footer"><div class="footer-inner"><span>${esc(siteTitle())}</span></div></footer>`;
  }

  function shell(main) {
    return `${header()}<div class="wrap">${main}</div>${footer()}`;
  }

  function homePage() {
    const activityCount = allActivities().length;
    const cards = subjects().map((subject) => `<a class="textbook" href="#/subject/${esc(subject.id)}"><span class="textbook-kicker">${esc(topics.listHeading)}</span><strong>${esc(subject.name)}</strong><span class="textbook-meta">탐구활동 ${activityCount} · 사례 ${cases.length}</span></a>`).join("");
    return `${header()}<main id="main" class="home"><div class="home-inner"><h1>${esc(siteTitle())}</h1><section class="catalog"><h2 class="section-title">교과</h2><div class="subject-grid">${cards}</div></section></div></main>${footer()}`;
  }

  function subjectPage(id, unitId) {
    const subject = subjects().find((item) => item.id === id);
    if (!subject) {
      return shell(`<main id="main"><p class="crumb"><a href="#/">교과</a></p><p class="empty-result">없는 교과입니다.</p></main>`);
    }
    const query = searchQuery.trim().toLowerCase();
    const activeUnit = topics.units.some((unit) => unit.id === unitId) ? unitId : "";
    const matches = (activity, item) => {
      const unitKey = activity && activity.unit ? activity.unit.id : "";
      if (activeUnit && unitKey !== activeUnit) return false;
      if (!query) return true;
      const title = activity ? activity.title : "";
      const extra = item ? item.title : "";
      return title.toLowerCase().includes(query) || extra.toLowerCase().includes(query) || (activity && String(activity.number) === query);
    };
    const filters = [`<a href="#/subject/${esc(subject.id)}"${activeUnit ? "" : ` aria-current="page"`}>전체</a>`].concat(topics.units.map((unit) => {
      const current = unit.id === activeUnit ? ` aria-current="page"` : "";
      return `<a href="#/subject/${esc(subject.id)}/${esc(unit.id)}"${current}>${esc(unit.title)}</a>`;
    })).join("");
    const units = topics.units.filter((unit) => !activeUnit || unit.id === activeUnit).map((unit) => {
      const rows = unit.activities.filter((activity) => matches({ ...activity, unit }));
      if (!rows.length) return "";
      const items = rows.map((activity) => {
        const count = casesFor(activity.id).length;
        const status = count > 0
          ? `<span class="status has-case">사례 ${count}</span>`
          : `<span class="status">준비 중</span>`;
        return `<li><a href="#/activity/${esc(activity.id)}"><span class="num">${activity.number}</span><span class="activity-title">${esc(activity.title)}</span>${status}</a></li>`;
      }).join("");
      return `<section class="unit"><h2>${esc(unit.title)}</h2><ul class="activity-grid">${items}</ul></section>`;
    }).join("");
    const anyActivity = topics.units.some((unit) => unit.activities.some((activity) => matches({ ...activity, unit })));
    const empty = anyActivity ? "" : `<p class="empty-result">해당하는 탐구활동이 없습니다.</p>`;
    const recent = cases.filter((item) => matches(findActivity(item.activityId), item)).map((item) => {
      const activity = findActivity(item.activityId);
      return `<a class="case-card" href="#/case/${esc(item.id)}/1"><p class="card-kicker">최근 등록 사례</p><h3>${esc(item.title)}</h3><ul class="meta"><li>탐구활동: ${esc(activity ? activity.title : item.activityId)}</li><li>설계: ${esc(item.design)}</li><li>대상·도구: ${esc(item.audienceTools)}</li><li>요약: ${esc(item.summary)}</li></ul></a>`;
    }).join("");
    const recentBlock = `<section class="recent"><h2 class="section-title">최근 등록 사례</h2>${recent || `<p class="empty-result">등록된 사례가 없습니다.</p>`}</section>`;
    return shell(`<main id="main"><p class="crumb"><a href="#/">교과</a></p><header class="page-head"><h1>${esc(subject.name)}</h1><p>${esc(topics.listHeading)}</p></header><nav class="filters" aria-label="단원">${filters}</nav><form class="search" role="search" action="javascript:void(0)"><label for="q">탐구활동 검색</label><input id="q" type="search" autocomplete="off" enterkeyhint="search" value="${esc(searchQuery)}" placeholder="탐구활동 제목"></form>${recentBlock}${empty}${units}</main>`);
  }

  function activityPage(id) {
    const activity = findActivity(id);
    if (!activity) {
      return shell(`<main id="main"><p class="crumb"><a href="${subjectHref()}">생명과학</a></p><p class="empty-result">없는 탐구활동입니다.</p></main>`);
    }
    const list = casesFor(activity.id);
    const body = list.length
      ? list.map((item) => `<a class="case-card" href="#/case/${esc(item.id)}/1"><p class="card-kicker">수업 사례</p><h3>${esc(item.title)}</h3><ul class="meta"><li>사례 ID: ${esc(item.id)}</li><li>설계: ${esc(item.design)}</li><li>대상·도구: ${esc(item.audienceTools)}</li><li>요약: ${esc(item.summary)}</li></ul></a>`).join("")
      : `<div class="empty-card"><p class="card-kicker">준비 중</p><p>등록된 사례가 없습니다.</p></div>`;
    return shell(`<main id="main"><p class="crumb"><a href="#/">교과</a> · <a href="${subjectHref()}">생명과학</a></p><header class="activity-head"><p class="kicker">${esc(activity.unit.title)}</p><h2>${activity.number}. ${esc(activity.title)}</h2></header><div class="case-list">${body}</div></main>`);
  }

  function worksheetDownloads(caseId) {
    return worksheetFiles
      .filter((item) => item && item.caseId === caseId && typeof item.file === "string" && /^worksheets\/[A-Za-z0-9._-]+\.(hwp|hwpx)$/.test(item.file))
      .map((item) => `<a class="file-btn" href="${esc(item.file)}" download>${esc(item.label || "활동지 내려받기")}</a>`)
      .join("");
  }

  function casePage(id, menuNumber) {
    const data = caseCache.get(id);
    if (!data) {
      return shell(`<main id="main"><p class="crumb"><a href="${subjectHref()}">생명과학</a></p><p class="empty-result">등록된 사례가 없습니다.</p></main>`);
    }
    const total = data.menus.length;
    const current = Math.min(Math.max(menuNumber, 1), total);
    const menu = data.menus[current - 1];
    if (!menu) {
      return shell(`<main id="main"><p class="crumb"><a href="${subjectHref()}">생명과학</a></p><p class="empty-result">이 메뉴는 없습니다.</p></main>`);
    }
    const tabs = data.menus.map((item, index) => {
      const number = index + 1;
      const currentAttr = number === current ? ` aria-current="page"` : "";
      return `<a href="#/case/${esc(data.id)}/${number}"${currentAttr}>${esc(item.title)}</a>`;
    }).join("");
    const previous = current > 1
      ? `<a href="#/case/${esc(data.id)}/${current - 1}"><small>이전</small>${esc(data.menus[current - 2].title)}</a>`
      : `<span class="disabled"><small>이전</small></span>`;
    const next = current < total
      ? `<a class="next" href="#/case/${esc(data.id)}/${current + 1}"><small>다음</small>${esc(data.menus[current].title)}</a>`
      : `<span class="next disabled"><small>다음</small></span>`;
    const worksheet = menu.title === "수업 활동지";
    const downloads = worksheet ? worksheetDownloads(data.id) : "";
    const article = worksheet
      ? `<div class="print-bar no-print"><button type="button" class="print-btn" data-print>A4 인쇄</button>${downloads}</div><article class="sheet"><h2>${esc(menu.title)}</h2><div class="prose">${renderMarkdown(menu.markdown)}</div></article>`
      : `<article class="panel"><h2>${esc(menu.title)}</h2><div class="prose">${renderMarkdown(menu.markdown)}</div></article>`;
    return shell(`<main id="main"><p class="crumb"><a href="${subjectHref()}">생명과학</a> · <a href="#/activity/${esc(data.activityId)}">${esc(data.activityTitle)}</a></p><header class="case-head"><p class="kicker">수업 사례</p><h2>${esc(data.title)}</h2><ul class="meta"><li>사례 ID: ${esc(data.id)}</li><li>탐구활동: ${esc(data.activityTitle)}</li><li>설계: ${esc(data.design)}</li><li>대상·도구: ${esc(data.audienceTools)}</li><li>요약: ${esc(data.summary)}</li></ul></header><nav class="menus" aria-label="사례 메뉴">${tabs}</nav>${article}<nav class="pager" aria-label="이전 다음 메뉴">${previous}${next}</nav></main>`);
  }

  async function ensureCase(id) {
    if (!/^[a-z0-9-]+$/.test(id)) return null;
    if (caseCache.has(id)) return caseCache.get(id);
    if (!cases.some((item) => item.id === id)) return null;
    const data = await loadJSON(`data/cases/${id}.json`);
    caseCache.set(id, data);
    return data;
  }

  async function render() {
    const route = parseRoute();
    const active = document.activeElement;
    const caret = active && active.id === "q" ? active.selectionStart : null;
    try {
      if (route.name === "case") await ensureCase(route.id);
      let html = "";
      if (route.name === "home") html = homePage();
      else if (route.name === "subject") html = subjectPage(route.id, route.unit);
      else if (route.name === "activity") html = activityPage(route.id);
      else html = casePage(route.id, route.menu);
      app.innerHTML = html;
      stamp += 1;
      app.dataset.ready = "1";
      app.dataset.stamp = String(stamp);
      const subject = route.name === "subject" ? subjects().find((item) => item.id === route.id) : null;
      const activity = route.name === "activity" ? findActivity(route.id) : null;
      const pageTitle = route.name === "case" && caseCache.get(route.id)
        ? `${caseCache.get(route.id).title} · ${siteTitle()}`
        : subject
          ? `${subject.name} · ${siteTitle()}`
          : activity
            ? `${activity.title} · ${siteTitle()}`
            : siteTitle();
      document.title = pageTitle;
      if (caret != null) {
        const field = document.getElementById("q");
        if (field) {
          field.focus();
          field.setSelectionRange(caret, caret);
        }
      } else if (renderCause === "route") {
        window.scrollTo(0, 0);
      }
    } catch (error) {
      app.innerHTML = `<main id="main" class="wrap"><p class="empty-result">자료를 불러오지 못했습니다.</p></main>`;
      app.dataset.ready = "error";
    }
  }

  app.addEventListener("input", (event) => {
    if (event.target.id !== "q") return;
    searchQuery = event.target.value;
    renderCause = "search";
    render();
  });

  app.addEventListener("click", (event) => {
    const button = event.target.closest("[data-print]");
    if (!button) return;
    document.body.classList.add("print-sheet");
    window.print();
  });

  window.addEventListener("afterprint", () => {
    document.body.classList.remove("print-sheet");
  });

  window.addEventListener("hashchange", () => {
    renderCause = "route";
    render();
  });

  Promise.all([loadJSON("data/topics.json"), loadJSON("data/cases/index.json"), loadJSON("data/worksheets.json")])
    .then(([topicData, indexData, worksheetData]) => {
      topics = topicData;
      cases = indexData;
      worksheetFiles = Array.isArray(worksheetData) ? worksheetData : [];
      return render();
    })
    .catch(() => {
      app.innerHTML = `<main id="main" class="wrap"><p class="empty-result">자료를 불러오지 못했습니다.</p></main>`;
      app.dataset.ready = "error";
    });
})();
