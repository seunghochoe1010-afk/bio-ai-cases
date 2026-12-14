import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = path.join(root, "content", "원본내용.md");
const source = fs.readFileSync(sourcePath, "utf8").replace(/\r\n/g, "\n");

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

const siteName = must(/^- 사이트 이름: (.+)$/m, "사이트 이름");
const presentationTitle = must(/^- 발표 제목: (.+)$/m, "발표 제목");

const listHeading = must(/^## (탐구활동 목록.*)$/m, "탐구활동 목록 제목");
const listPart = source.split(/^## 수업 사례:/m)[0];
const unitChunks = listPart.split(/^### /m).slice(1);
const units = unitChunks.map((chunk, index) => {
  const [titleLine, ...rest] = chunk.split("\n");
  const activities = [];
  for (const line of rest) {
    const match = line.match(/^(\d+)\. (.+?)\s*$/);
    if (!match) continue;
    const number = Number(match[1]);
    activities.push({
      id: `act-${String(number).padStart(2, "0")}`,
      number,
      title: match[2].trim(),
    });
  }
  return {
    id: `unit-${index + 1}`,
    title: titleLine.trim(),
    activities,
  };
});

const activityCount = units.reduce((sum, unit) => sum + unit.activities.length, 0);
if (units.length !== 3) throw new Error(`대단원 수가 3이 아닙니다: ${units.length}`);
if (activityCount !== 22) throw new Error(`탐구활동 수가 22가 아닙니다: ${activityCount}`);

const caseBlocks = source.split(/^## 수업 사례:/m).slice(1);
if (caseBlocks.length !== 1) throw new Error(`수업 사례 수가 1이 아닙니다: ${caseBlocks.length}`);

const block = caseBlocks[0];
const caseTitle = block.split("\n")[0].trim();
const caseId = must(/^- 사례 ID: (.+)$/m, "사례 ID");
const activityTitle = block.match(/^- 탐구활동: (.+)$/m)[1].trim();
const design = block.match(/^- 설계: (.+)$/m)[1].trim();
const audienceTools = block.match(/^- 대상·도구: (.+)$/m)[1].trim();
const summary = block.match(/^- 요약: (.+)$/m)[1].trim();

const activity = units.flatMap((unit) => unit.activities).find((item) => item.title === activityTitle);
if (!activity) throw new Error(`탐구활동 제목과 맞는 목록 항목이 없습니다: ${activityTitle}`);

const menuParts = block.split(/^### 메뉴: /m).slice(1);
const menus = menuParts.map((part) => {
  const newline = part.indexOf("\n");
  const title = part.slice(0, newline).trim();
  const markdown = part.slice(newline + 1).replace(/\s+$/, "");
  return { title, markdown };
});

if (menus.length !== 9) throw new Error(`메뉴 수가 9가 아닙니다: ${menus.length}`);
menus.forEach((menu, index) => {
  if (menu.title !== MENU_TITLES[index]) {
    throw new Error(`메뉴 제목이 다릅니다: ${menu.title} / ${MENU_TITLES[index]}`);
  }
  if (!menu.markdown.trim()) throw new Error(`메뉴 본문이 비어 있습니다: ${menu.title}`);
});

const topics = {
  title: "과학 사례집",
  siteName,
  presentationTitle,
  listHeading,
  subjects: [{ id: "biology", name: "생명과학" }],
  units,
};

const caseData = {
  id: caseId,
  title: caseTitle,
  activityId: activity.id,
  activityTitle,
  design,
  audienceTools,
  summary,
  menus,
};

const indexEntry = {
  id: caseId,
  activityId: activity.id,
  title: caseTitle,
  design,
  audienceTools,
  summary,
};

const template = {
  _comment:
    "이 파일을 복사해 data/cases/<id>.json으로 저장합니다. index.json에는 한 줄만 추가합니다. 학교명, 사람 이름, 학번, 연락처, 연구 원고는 넣지 않습니다. 메뉴 제목 9개는 바꾸지 않습니다.",
  id: "",
  title: "",
  activityId: "",
  activityTitle: "",
  design: "",
  audienceTools: "",
  summary: "",
  menus: MENU_TITLES.map((title) => ({ title, markdown: "" })),
};

const dataDir = path.join(root, "data");
const casesDir = path.join(dataDir, "cases");
fs.mkdirSync(casesDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, "topics.json"), `${JSON.stringify(topics, null, 2)}\n`);
fs.writeFileSync(path.join(casesDir, `${caseId}.json`), `${JSON.stringify(caseData, null, 2)}\n`);
fs.writeFileSync(path.join(casesDir, "_template.json"), `${JSON.stringify(template, null, 2)}\n`);
fs.writeFileSync(path.join(casesDir, "index.json"), `[\n${JSON.stringify(indexEntry)}\n]\n`);

console.log(`site: ${siteName}`);
console.log(`units: ${units.length}, activities: ${activityCount}, case: ${caseId}, menus: ${menus.length}`);
