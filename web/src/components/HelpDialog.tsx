import { createEffect, createSignal, onCleanup } from "solid-js";
import { HELP_KEY, storageSet } from "~/lib/storage";
import { CYCLE, MARK_LABEL } from "~/lib/types";
import type { Mark } from "~/lib/types";

export function HelpDialog(props: { open: () => boolean; onClose: () => void }) {
  let dlg!: HTMLDialogElement;

  const [step, setStep] = createSignal(1);
  const [demoMark, setDemoMark] = createSignal<Mark>("o");
  const [tryMark, setTryMark] = createSignal<Mark>("o");

  createEffect(() => {
    if (!props.open()) return;
    setStep(1);
    document.documentElement.classList.add("modal-open");
    if (typeof dlg.showModal === "function") dlg.showModal();
    else dlg.setAttribute("open", "");
  });

  // ③단계 데모: 열려 있고 3단계일 때만 1.1초 간격으로 판정을 순환시킨다
  createEffect(() => {
    if (!props.open() || step() !== 3) return;
    const order: Mark[] = ["o", "b", "s"];
    let idx = 0;
    const tick = () => { setDemoMark(order[idx % order.length]); idx++; };
    tick();
    const timer = setInterval(tick, 1100);
    onCleanup(() => clearInterval(timer));
  });

  function next() {
    if (step() < 4) setStep(step() + 1);
    else dlg.close();
  }
  function prev() {
    if (step() > 1) setStep(step() - 1);
  }
  function cycleTry() {
    setTryMark(CYCLE[tryMark()]);
  }
  function handleClose() {
    document.documentElement.classList.remove("modal-open");
    storageSet(HELP_KEY, "1");
    props.onClose();
  }

  return (
    <dialog
      id="help"
      aria-labelledby="help-title"
      ref={dlg}
      onClose={handleClose}
      // 배경(::backdrop 자리) 클릭 시 닫기 — 다이얼로그는 padding:0이라 자식이 전체를
      // 채우므로 target === dlg는 정확히 바깥을 눌렀을 때만 참이다.
      onClick={(e) => { if (e.target === dlg) dlg.close(); }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" && step() < 4) setStep(step() + 1);
        else if (e.key === "ArrowLeft" && step() > 1) setStep(step() - 1);
      }}
    >
      <div class="help-head">
        <h2 id="help-title">사용법 <span class="help-count" id="help-count">{`${step()} / 4`}</span></h2>
        <button type="button" class="icon minor" aria-label="사용법 닫기" onClick={() => dlg.close()}>×</button>
      </div>

      <div class="help-body">
        <section class="help-step" data-step="1" hidden={step() !== 1}>
          <h3>① 게임 설정: 자모 개수 N 정하기</h3>
          {/* 줄바꿈이 태그와 인접하면 JSX는 공백을 지우므로(HTML은 공백 렌더링) 명시한다 */}
          <p>이 도구는 워들을 대신 풀어 주지 않습니다. 다른 곳에서 하고 있는 자모 워들의{" "}
            <b>정답 단어를 자음·모음으로 완전히 분해했을 때의 개수</b>를 먼저 정하고 「시작」을 누르세요.</p>
          <p class="demo-line">
            <b>코들</b> →{" "}
            <span class="tiles">
              <span class="tile small o">ㅋ</span><span class="tile small o">ㅗ</span><span class="tile small o">ㄷ</span><span class="tile small o">ㅡ</span><span class="tile small o">ㄹ</span>
            </span>
            5자모
          </p>
          <p>게임 화면을 찍은 사진이 있으면 「스크린샷으로 시작하기」로 지금까지의 기록을 한 번에 채울 수 있습니다.</p>
        </section>

        <section class="help-step" data-step="2" hidden={step() !== 2}>
          <h3>② 단어 고르기</h3>
          <p>추천에서 하나를 골라 <b>게임에도 똑같이 입력</b>하세요. 이미 다른 단어를 넣었다면
            그 단어를 적고 「다음」을 누르면 됩니다.</p>
        </section>

        <section class="help-step" data-step="3" hidden={step() !== 3}>
          <h3>③ 색 옮기기</h3>
          <p>타일을 누를 때마다 판정이 순환합니다. 직접 눌러 보세요. 아래 타일은 색이
            스스로 바뀌며 순서를 보여 줍니다.</p>
          <div class="help-try-row">
            <button type="button" class={`tile ${tryMark()}`} id="help-try" data-m={tryMark()} onClick={cycleTry}>ㅅ</button>
            <span class="hint" id="help-try-label">{MARK_LABEL[tryMark()]}</span>
          </div>
          <div class="help-try-row" aria-hidden="true">
            <span class={`tile ${demoMark()}`} id="help-demo-tile">ㅅ</span>
            <span class="hint" id="help-demo-label">{MARK_LABEL[demoMark()]}</span>
          </div>
          <ul class="help-legend">
            <li><span class="tile small o" />회색 — 정답에 없음</li>
            <li><span class="tile small b" />노랑 — 포함되지만 다른 자리</li>
            <li><span class="tile small s" />초록 — 자리까지 일치</li>
          </ul>
        </section>

        <section class="help-step" data-step="4" hidden={step() !== 4}>
          <h3>④ 정답이 나올 때까지 반복</h3>
          <p>「기록에 추가」를 누르면 후보가 좁혀지고 다시 단어 고르기로 돌아갑니다. 정답이 나올 때까지
            ②와 ③을 반복하세요.</p>
          <p>이미 <b>초록으로 확정된 자리는 다음 추측에서 자동으로 초록으로 채워집니다</b> —
            같은 정보를 매번 다시 입력할 필요가 없습니다.</p>
          <p>잘못 넣은 줄은 기록에서 「고치기」로 다시 고를 수 있습니다.</p>
        </section>
      </div>

      <div class="help-nav">
        <button type="button" class="minor" id="help-skip" hidden={step() !== 1} onClick={() => dlg.close()}>건너뛰기</button>
        <button type="button" class="minor" id="help-prev" hidden={step() <= 1} onClick={prev}>이전</button>
        <span class="help-spacer" />
        <button type="button" id="help-next" autofocus onClick={next}>{step() === 4 ? "시작하기" : "다음 →"}</button>
      </div>
    </dialog>
  );
}
