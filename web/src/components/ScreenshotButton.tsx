import type { ScreenshotImport } from "~/state/screenshot-import";

export function ScreenshotButton(props: { screenshots: ScreenshotImport; label: string; minor?: boolean }) {
  let fileInput!: HTMLInputElement;

  return (
    <>
      <button
        type="button"
        class="screenshot-open"
        classList={{ minor: props.minor }}
        disabled={!props.screenshots.canImport()}
        onClick={() => fileInput.click()}
      >{props.screenshots.isReading() ? "읽는 중…" : props.label}</button>
      <input
        type="file"
        class="screenshot-file"
        accept="image/*"
        hidden
        ref={fileInput}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void props.screenshots.importScreenshot(file);
        }}
      />
    </>
  );
}
