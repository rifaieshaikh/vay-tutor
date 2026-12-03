export const IMPORT_STAGES = ["Upload", "Match", "Resolve", "Review"] as const;

export type ImportStageIndex = 0 | 1 | 2 | 3;

export function ImportStageNav({
  step,
  onStep,
  canGoTo,
}: {
  step: number;
  onStep?: (index: ImportStageIndex) => void;
  canGoTo?: (index: number) => boolean;
}) {
  const current = step >= IMPORT_STAGES.length ? -1 : step;
  return (
    <nav className="wizard wizard-steps import-stage-nav" aria-label="Import stages">
      <ol>
        {IMPORT_STAGES.map((label, index) => {
          const enabled = canGoTo ? canGoTo(index) : index <= step;
          return (
            <li key={label}>
              <button
                type="button"
                aria-current={current === index ? "step" : undefined}
                disabled={!enabled}
                onClick={() => {
                  if (enabled && onStep) onStep(index as ImportStageIndex);
                }}
              >
                <span className="wizard-index">{index + 1}</span>
                {label}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}