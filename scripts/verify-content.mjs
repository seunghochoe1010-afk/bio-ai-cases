import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "content", "원본내용.md"), "utf8").replace(/\r\n/g, "\n");
const shotsDir = path.join(root, "verification", "screenshots");
const MENU_TITLES = [
  "기본 개요",
  "활용 도구·역할과 범위",
  "활용 방법",
  "활용 과정에서의 안내",
  "활용 유의사항",
  "평가 기준",
  "평가를 위한 공유방법",
  "전체 과정안",
  "수업 활동지",
];

function must(re, label) {
  const match = source.match(re);
  if (!match) throw new Error(`원본에서 찾지 못했습니다: ${label}`);
  return match[1].trim();
}

function cleanInline(value) {
  return value
    .replace(/\\([\\`*_{}\[\]()#+\-.!<>])/g, "$1")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isRuleRow(line) {
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function plainLines(markdown) {
  let text = markdown.replace(/\r\n/g, "\n");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/(p|div|tr|li|h[1-6]|table|ul|ol)>/gi, "\n");
  text = text.replace(/<\/?(?:table|thead|tbody|tfoot|tr|th|td|colgroup|col|ul|ol|li|strong|em|p|span)\b[^>]*>/gi, "");
  const lines = [];
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    if (raw.trim().startsWith("|")) {
      if (isRuleRow(raw)) continue;
      let row = raw.trim().replace(/^\|/, "").replace(/\|$/, "");
      for (const cell of row.split("|")) {
        const cleaned = cleanInline(cell);
        if (cleaned) lines.push(cleaned);
      }
      continue;
    }
    let line = raw.replace(/^#{1,6}\s+/, "").replace(/^\s*[-*]\s+/, "");
    line = cleanInline(line);
    if (line) lines.push(line);
  }
  return lines;
}

function compact(value) {
  return value.replace(/\s+/g, "");
}

function contained(hay, line) {
  const compactHay = compact(hay);
  if (compactHay.includes(compact(line))) return true;
  const stripped = line.replace(/^\d+\.\s+/, "");
  return stripped !== line && compactHay.includes(compact(stripped));
}

function caseMenus() {
  const block = source.split(/^## 수업 사례:/m)[1];
  if (!block) throw new Error("수업 사례가 없습니다.");
  return block.split(/^### 메뉴: /m).slice(1).map((part) => {
    const newline = part.indexOf("\n");
    return {
      title: part.slice(0, newline).trim(),
      lines: plainLines(part.slice(newline + 1)),
    };
  });
}

function activityTitles() {
  const listPart = source.split(/^## 수업 사례:/m)[0];
  return listPart.split(/^### /m).slice(1).map((chunk) => {
    const [titleLine, ...rest] = chunk.split("\n");
    const titles = [];
    for (const line of rest) {
      const match = line.match(/^(\d+)\. (.+?)\s*$/);
      if (match) titles.push(match[2].trim());
    }
    return { title: titleLine.trim(), activities: titles };
  });
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".html") return "text/html; charset=utf-8";
  if (ext === ".css") return "text/css; charset=utf-8";
  if (ext === ".js") return "text/javascript; charset=utf-8";
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".png") return "image/png";
  if (ext === ".svg") return "image/svg+xml";
  return "application/octet-stream";
}

function startServer() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === "/") pathname = "/index.html";
    const filePath = path.resolve(root, `.${pathname}`);
    const relative = path.relative(root, filePath);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      response.writeHead(403);
      response.end();
      return;
    }
    fs.readFile(filePath, (error, data) => {
      if (error) {
        response.writeHead(404);
        response.end("not found");
        return;
      }
      response.writeHead(200, { "Content-Type": contentType(filePath), "Cache-Control": "no-store" });
      response.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.pending = new Map();
    this.handlers = [];
    this.ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      } else if (message.method) {
        this.handlers.forEach((handler) => handler(message));
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.next++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(handler) {
    this.handlers.push(handler);
  }
}

function chromePath() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  return candidates.find((candidate) => fs.existsSync(candidate));
}

async function launchChrome() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bio-ai-cases-"));
  const executable = chromePath();
  if (!executable) throw new Error("Chrome 또는 Edge를 찾지 못했습니다.");
  const child = spawn(executable, [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--disable-extensions",
    "--disable-background-networking",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "about:blank",
  ], { stdio: "ignore" });
  const portFile = path.join(userDataDir, "DevToolsActivePort");
  const started = Date.now();
  while (!fs.existsSync(portFile)) {
    if (child.exitCode != null) throw new Error("브라우저가 바로 종료되었습니다.");
    if (Date.now() - started > 15000) throw new Error("브라우저 디버그 포트가 열리지 않았습니다.");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const port = fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0].trim();
  const version = await fetch(`http://127.0.0.1:${port}/json/version`).then((response) => response.json());
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  const browser = new Cdp(ws);
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  return { child, userDataDir, browser, sessionId };
}

async function evalValue(browser, sessionId, expression) {
  const result = await browser.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  }, sessionId);
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "evaluate failed");
  }
  return result.result?.value;
}

async function waitFor(browser, sessionId, expression, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const value = await evalValue(browser, sessionId, expression);
      if (value) return value;
    } catch (error) {
      if (Date.now() - start > timeout - 200) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  throw new Error(`시간 초과: ${expression}`);
}

async function setViewport(browser, sessionId, width) {
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width,
    height: width < 500 ? 844 : 900,
    deviceScaleFactor: 1,
    mobile: width < 500,
  }, sessionId);
}

async function screenshot(browser, sessionId, filePath) {
  const layout = await browser.send("Page.getLayoutMetrics", {}, sessionId);
  const size = layout.cssContentSize || layout.contentSize;
  const image = await browser.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: size.width, height: size.height, scale: 1 },
  }, sessionId);
  fs.writeFileSync(filePath, Buffer.from(image.data, "base64"));
}

async function overflow(browser, sessionId) {
  return evalValue(browser, sessionId, `(() => {
    const root = document.documentElement;
    const page = root.scrollWidth - root.clientWidth;
    const offenders = [];
    for (const el of document.body.querySelectorAll("*")) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0) continue;
      if (el.closest(".table-scroll") && el.closest(".table-scroll") !== el) continue;
      if (rect.right > root.clientWidth + 1 || rect.left < -1) {
        offenders.push((el.className && String(el.className)) || el.tagName);
      }
    }
    return { page, clientWidth: root.clientWidth, offenders: offenders.slice(0, 8) };
  })()`);
}

function assertOverflow(label, info, failures) {
  if (info.page > 1) {
    failures.push(`${label}: 페이지 가로 스크롤 ${info.page}px, 너비 ${info.clientWidth}, 요소 ${info.offenders.join(", ")}`);
  }
}

async function main() {
  const failures = [];
  const consoleErrors = [];
  const menus = caseMenus();
  if (menus.length !== 9) failures.push(`메뉴 수 ${menus.length}`);
  menus.forEach((menu, index) => {
    if (menu.title !== MENU_TITLES[index]) failures.push(`메뉴 제목 불일치 ${menu.title}`);
    if (!menu.lines.length) failures.push(`메뉴 본문 추출 실패 ${menu.title}`);
  });
  const units = activityTitles();
  const siteName = must(/^- 사이트 이름: (.+)$/m, "사이트 이름");
  const presentationTitle = must(/^- 발표 제목: (.+)$/m, "발표 제목");
  const listHeading = must(/^## (탐구활동 목록.*)$/m, "탐구활동 목록");
  const caseTitle = source.split(/^## 수업 사례:/m)[1].split("\n")[0].trim();
  const caseId = must(/^- 사례 ID: (.+)$/m, "사례 ID");
  const activityTitle = source.match(/^- 탐구활동: (.+)$/m)[1].trim();
  const design = source.match(/^- 설계: (.+)$/m)[1].trim();
  const audienceTools = source.match(/^- 대상·도구: (.+)$/m)[1].trim();
  const summary = source.match(/^- 요약: (.+)$/m)[1].trim();

  fs.mkdirSync(shotsDir, { recursive: true });
  const server = await startServer();
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}/`;
  let chrome;
  try {
    chrome = await launchChrome();
    const { browser, sessionId } = chrome;
    browser.on((message) => {
      if (message.sessionId && message.sessionId !== sessionId) return;
      const params = message.params || {};
      if (message.method === "Runtime.exceptionThrown") {
        consoleErrors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || "exception");
      }
      if (message.method === "Runtime.consoleAPICalled" && params.type === "error") {
        const text = (params.args || []).map((arg) => arg.value || arg.description || "").join(" ");
        if (!/favicon/i.test(text)) consoleErrors.push(text || "console.error");
      }
      if (message.method === "Network.responseReceived") {
        const response = params.response || {};
        const url = response.url || "";
        if (response.status >= 400 && !/favicon\.ico/i.test(url) && url.startsWith(origin)) {
          consoleErrors.push(`HTTP ${response.status} ${url}`);
        }
      }
    });
    await browser.send("Runtime.enable", {}, sessionId);
    await browser.send("Network.enable", {}, sessionId);
    await browser.send("Page.enable", {}, sessionId);
    await browser.send("Log.enable", {}, sessionId);

    async function openHash(hash) {
      const before = await evalValue(browser, sessionId, `document.querySelector('#app')?.dataset.stamp || ''`);
      if (!before) {
        await browser.send("Page.navigate", { url: `${origin}${hash}` }, sessionId);
      } else {
        await evalValue(browser, sessionId, `location.hash = ${JSON.stringify(hash.replace(/^#?/, "#"))}`);
      }
      await waitFor(
        browser,
        sessionId,
        `document.querySelector('#app')?.dataset.ready === '1' && document.querySelector('#app')?.dataset.stamp !== ${JSON.stringify(before)}`,
      );
    }

    async function text() {
      return evalValue(browser, sessionId, `document.querySelector('#app').innerText`);
    }

    await setViewport(browser, sessionId, 1280);
    await openHash("#/");
    let gate = await text();
    for (const required of ["과학 사례집", "생명과학"]) {
      if (!contained(gate, required)) failures.push(`첫 화면에 없음: ${required.slice(0, 80)}`);
    }
    if (gate.includes(siteName) || gate.includes(presentationTitle)) {
      failures.push("첫 화면에 긴 생명과학 제목이 남아 있습니다.");
    }
    if (gate.includes("포스터용 QR")) failures.push("첫 화면에 포스터용 QR이 있습니다.");
    assertOverflow("첫 화면 1280", await overflow(browser, sessionId), failures);

    await openHash("#/subject/biology");
    let home = await text();
    for (const required of [listHeading, caseTitle, summary, design, audienceTools, activityTitle, "전체"]) {
      if (!contained(home, required)) failures.push(`생명과학 화면에 없음: ${required.slice(0, 80)}`);
    }
    for (const unit of units) {
      if (!contained(home, unit.title)) failures.push(`대단원 누락: ${unit.title}`);
      if (unit.activities.length === 0) failures.push(`활동 없음: ${unit.title}`);
      for (const title of unit.activities) {
        if (!contained(home, title)) failures.push(`탐구활동 누락: ${title}`);
      }
    }
    const activityCount = units.reduce((sum, unit) => sum + unit.activities.length, 0);
    if (activityCount !== 22) failures.push(`탐구활동 수 ${activityCount}`);
    if (!contained(home, "준비 중")) failures.push("차례에 준비 중 없음");
    if (!contained(home, "사례 1")) failures.push("차례에 사례 1 없음");
    assertOverflow("차례 1280", await overflow(browser, sessionId), failures);
    await screenshot(browser, sessionId, path.join(shotsDir, "toc-1280.png"));

    await evalValue(browser, sessionId, `(() => {
      const input = document.querySelector('#q');
      input.value = '혈액형';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(browser, sessionId, `document.body.innerText.includes('혈액형 판별하기') && !document.body.innerText.includes('생물과 비생물의 특성 비교하기')`);
    await evalValue(browser, sessionId, `(() => {
      const input = document.querySelector('#q');
      input.value = '없는검색어xyz';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(browser, sessionId, `document.body.innerText.includes('해당하는 탐구활동이 없습니다.')`);
    await setViewport(browser, sessionId, 390);
    assertOverflow("검색 390", await overflow(browser, sessionId), failures);
    await screenshot(browser, sessionId, path.join(shotsDir, "search-390.png"));
    await evalValue(browser, sessionId, `(() => {
      const input = document.querySelector('#q');
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(browser, sessionId, `document.body.innerText.includes('생물과 비생물의 특성 비교하기')`);

    await setViewport(browser, sessionId, 390);
    await openHash("#/activity/act-01");
    let emptyPage = await text();
    if (!contained(emptyPage, "생물과 비생물의 특성 비교하기")) failures.push("빈 탐구활동 제목 누락");
    if (!contained(emptyPage, "등록된 사례가 없습니다.")) failures.push("빈 탐구활동 안내 누락");
    if (!contained(emptyPage, "준비 중")) failures.push("빈 탐구활동 준비 중 누락");
    assertOverflow("빈 활동 390", await overflow(browser, sessionId), failures);
    await screenshot(browser, sessionId, path.join(shotsDir, "activity-empty-390.png"));

    await setViewport(browser, sessionId, 1280);
    await openHash("#/activity/act-14");
    let activityPage = await text();
    if (!contained(activityPage, activityTitle)) failures.push("사례 있는 탐구활동 제목 누락");
    if (!contained(activityPage, caseTitle)) failures.push("탐구활동 목록에 사례 제목 누락");
    assertOverflow("활동 14 1280", await overflow(browser, sessionId), failures);
    await screenshot(browser, sessionId, path.join(shotsDir, "activity-bci-1280.png"));

    for (let index = 0; index < menus.length; index += 1) {
      const menu = menus[index];
      await openHash(`#/case/${caseId}/${index + 1}`);
      const page = await text();
      if (!contained(page, menu.title)) failures.push(`메뉴 제목 화면 누락: ${menu.title}`);
      const missing = menu.lines.filter((line) => !contained(page, line));
      missing.forEach((line) => failures.push(`[${menu.title}] 누락: ${line.slice(0, 140)}`));
      for (const field of [caseTitle, caseId, activityTitle, design, audienceTools, summary]) {
        if (!contained(page, field)) failures.push(`사례 머리글 누락(${menu.title}): ${field.slice(0, 80)}`);
      }
      const width = index === 5 || index === 7 ? 390 : 1280;
      await setViewport(browser, sessionId, width);
      assertOverflow(`${menu.title} ${width}`, await overflow(browser, sessionId), failures);
      if (index === 0 || index === 5 || index === 7 || index === 8) {
        await screenshot(browser, sessionId, path.join(shotsDir, `menu-${index + 1}-${width}.png`));
      }
      await setViewport(browser, sessionId, 1280);
    }

    await openHash(`#/case/${caseId}/1`);
    await evalValue(browser, sessionId, `document.querySelector('.pager a').click()`);
    await waitFor(browser, sessionId, `location.hash.endsWith('/2')`);
    if (!(await text()).includes(MENU_TITLES[1])) failures.push("다음 이동 실패");
    await evalValue(browser, sessionId, `document.querySelector('.pager a').click()`);
    await waitFor(browser, sessionId, `location.hash.endsWith('/1')`);
    await openHash(`#/case/${caseId}/9`);
    const printState = await evalValue(browser, sessionId, `(() => {
      window.print = function () { window.__printed = document.body.classList.contains('print-sheet'); };
      document.querySelector('[data-print]').click();
      return {
        label: document.querySelector('[data-print]')?.textContent || '',
        printed: window.__printed === true,
        sheet: !!document.querySelector('.sheet')
      };
    })()`);
    if (printState.label !== "A4 인쇄") failures.push(`인쇄 버튼 문구: ${printState.label}`);
    if (!printState.printed || !printState.sheet) failures.push("A4 인쇄 동작 실패");
    await browser.send("Emulation.setEmulatedMedia", { media: "print" }, sessionId);
    await setViewport(browser, sessionId, 794);
    assertOverflow("활동지 인쇄", await overflow(browser, sessionId), failures);
    await screenshot(browser, sessionId, path.join(shotsDir, "worksheet-print.png"));
    await browser.send("Emulation.setEmulatedMedia", { media: "screen" }, sessionId);

    await setViewport(browser, sessionId, 390);
    await openHash("#/");
    assertOverflow("첫 화면 390", await overflow(browser, sessionId), failures);
    await openHash("#/subject/biology");
    assertOverflow("차례 390", await overflow(browser, sessionId), failures);
    await screenshot(browser, sessionId, path.join(shotsDir, "toc-390.png"));

    await setViewport(browser, sessionId, 1280);
    await openHash(`#/case/${caseId}/9`);
    assertOverflow("활동지 1280", await overflow(browser, sessionId), failures);
    await screenshot(browser, sessionId, path.join(shotsDir, "worksheet-1280.png"));

    const forbidden = ["조사·표현", "실험·관찰", "모의활동"];
    const homeAgain = await evalValue(browser, sessionId, `document.body.innerText`);
    await openHash("#/subject/biology");
    const tocText = await text();
    for (const word of forbidden) {
      if (tocText.includes(word)) failures.push(`활동 유형 분류가 차례에 있습니다: ${word}`);
    }
    if (homeAgain.includes("토론하기") && !source.includes("토론하기")) {
      failures.push("원본에 없는 활동 유형이 있습니다.");
    }
  } finally {
    if (chrome) {
      try { chrome.browser.ws.close(); } catch { /* already closed */ }
      try {
        spawn("taskkill", ["/PID", String(chrome.child.pid), "/T", "/F"], { stdio: "ignore" });
      } catch { /* already exited */ }
      await new Promise((resolve) => setTimeout(resolve, 400));
      try { fs.rmSync(chrome.userDataDir, { recursive: true, force: true }); } catch { /* profile lock */ }
    }
    await new Promise((resolve) => server.close(resolve));
  }

  const checked = menus.reduce((sum, menu) => sum + menu.lines.length, 0);
  console.log(`비교한 메뉴 본문 줄: ${checked}`);
  console.log(`콘솔/네트워크 오류: ${consoleErrors.length}`);
  consoleErrors.forEach((error) => console.log(`ERROR ${error}`));
  console.log(`누락/검증 실패: ${failures.length}`);
  failures.slice(0, 80).forEach((failure) => console.log(`FAIL ${failure}`));
  if (failures.length || consoleErrors.length) process.exit(1);
  console.log("검증 통과");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
