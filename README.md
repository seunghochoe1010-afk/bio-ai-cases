# 생명과학 탐구활동 × 생성형 AI 사례집

고등학교 생명과학 탐구활동에서 학생의 생성형 AI 활용을 위해 예비 과학교사가 설계한 수업 사례를 모아 두는 정적 사이트입니다. 교과를 더 둘 수 있게 첫 화면은 교과 선택이고, 지금은 생명과학만 있습니다.

사례 문장은 `content/원본내용.md`에서 가져옵니다. 화면의 사례 글은 그 문장, 표, 숫자를 그대로 보여 줍니다.

## 로컬에서 보기

저장소 루트에서 정적 서버를 띄운 뒤 브라우저로 엽니다. 파일을 더블클릭해 `file://`로 열면 사례 데이터를 불러오지 못합니다.

```powershell
python -m http.server 8080
```

브라우저에서 `http://127.0.0.1:8080/#/` 를 엽니다.

주소는 해시로 나뉩니다.

- `#/` 교과 선택
- `#/subject/biology` 생명과학 탐구활동 전체
- `#/subject/biology/unit-2` 선택한 단원
- `#/activity/act-14` 탐구활동
- `#/case/bci-01/1` 사례의 1번 메뉴

## 화면

- 첫 화면에서 생명과학 교과를 누릅니다. 다른 과학 교과는 `data/topics.json`의 `subjects`에 같은 형식으로 더할 수 있습니다.
- 생명과학 화면은 탐구활동 전체를 보여 주고, 단원 목차에서 대단원을 고르면 그 단원만 남습니다. 사례가 있으면 사례 수, 없으면 준비 중으로 표시합니다. 최근 등록 사례와 탐구활동 검색창이 있습니다.
- 탐구활동을 누르면 그 활동의 사례 목록이 나옵니다. 사례가 없으면 안내 문구가 나옵니다.
- 사례는 메뉴 9개를 눌러 보고, 이전과 다음으로 이동합니다.
- 첫 화면 제목은 과학 사례집입니다.
- 수업 활동지는 종이 활동지처럼 보이며, A4 인쇄 버튼이 있습니다. `data/worksheets.json`에 올린 한글 파일이 있으면 그 메뉴에서 내려받을 수 있습니다.

탐구활동의 활동 유형 분류는 화면에 넣지 않습니다.

## 사례 추가

새 사례는 JSON 파일 하나와 `data/cases/index.json`의 한 줄이면 됩니다. 빌드 과정은 없습니다.

1. `data/cases/_template.json`을 복사해 `data/cases/<id>.json`으로 저장합니다. `id`는 영문 소문자, 숫자, 하이픈만 씁니다. 예: `bci-02`.
2. 메뉴 제목 9개는 템플릿에 있는 그대로 둡니다.
   - 기본 개요
   - 활용 도구·역할과 범위
   - 활용 방법
   - 활용 과정에서의 안내
   - 활용 유의사항
   - 평가 기준
   - 평가를 위한 공유방법
   - 전체 과정안
   - 수업 활동지
3. 각 메뉴의 `markdown`에 원본 글을 그대로 넣습니다. 문장을 요약하거나 윤문하지 않습니다. HTML 표는 원본의 `<table>`을 그대로 두어도 됩니다.
4. `activityId`는 `data/topics.json`에 있는 탐구활동 id와 같게 적습니다. 예: 14번 활동은 `act-14`.
5. `data/cases/index.json` 배열의 맨 앞에 사례 한 줄을 추가합니다. 앞에 있을수록 차례의 최근 등록 사례에서 먼저 보입니다.

한 줄의 예:

```json
{"id":"bci-02","activityId":"act-14","title":"사례 제목","design":"","audienceTools":"","summary":""}
```

`title`, `design`, `audienceTools`, `summary`는 사례 파일의 같은 항목과 같게 적습니다.

학교명, 사람 이름, 학번, 연락처, 연구 원고는 넣지 않습니다. 새 원본 글을 정리하기 전에는 `inbox/`에 두고, 학교명과 이름을 지운 뒤 반영합니다.

수업 활동지 한글 파일은 `worksheets/`에 사례 ID로 저장합니다. 예: `worksheets/bci-01.hwpx`. 그다음 `data/worksheets.json`에 한 줄을 넣습니다.

```json
{"caseId":"bci-01","file":"worksheets/bci-01.hwpx","label":"활동지 HWPX 내려받기"}
```

`.hwp`와 `.hwpx` 둘 다 됩니다. 이 폴더의 한글 파일만 저장소에 올라가고, 다른 곳의 한글 파일은 올라가지 않습니다.

## 배포

GitHub Pages에서 **Deploy from a branch**, 브랜치 `main`, 폴더 `/ (root)` 로 배포합니다. 루트의 `.nojekyll` 때문에 `_template.json`도 함께 올라갑니다.

배포 주소는 `https://seunghochoe1010-afk.github.io/bio-ai-cases/` 입니다.

## 원본과 화면 글 비교

`scripts/verify-content.mjs`는 로컬 서버를 띄워 차례, 탐구활동, 사례 9개 메뉴의 화면 글이 `content/원본내용.md`에서 빠지지 않았는지 확인합니다.

```powershell
node scripts/verify-content.mjs
```
