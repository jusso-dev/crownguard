import { catalogue, ensurePlatforms, platformQuestionIds } from "../../content/catalogue";
import { useEnsurePlatforms } from "../../content/useCatalogue";
import { onlyLicence } from "../../engine/licence";
import { useStore } from "../store";
import { Card, Field, inputClass, StepHeader } from "../ui";

export function EnvironmentStep() {
  const { assessment, update } = useStore();
  const bundles = [...catalogue.platforms.values()];
  useEnsurePlatforms(assessment.platforms);

  const togglePlatform = (id: string, on: boolean) => {
    if (on) void ensurePlatforms([id]);
    update((a) => ({
      platforms: on ? [...a.platforms, id] : a.platforms.filter((p) => p !== id),
      licence: on && !a.licence[id] ? { ...a.licence, ...onlyLicence(catalogue.platforms.get(id)?.platform) } : a.licence,
    }));
  };
  const toggleModule = (pid: string, mid: string, on: boolean) =>
    update((a) => {
      const current = a.modules[pid] ?? [];
      return { modules: { ...a.modules, [pid]: on ? [...current, mid] : current.filter((m) => m !== mid) } };
    });

  return (
    <>
      <StepHeader title="Your environment">
        Choose the platforms your organisation runs on, as many as you use. Your licence tier tells the report which
        fixes you already own and which need an upgrade.
      </StepHeader>
      <div className="grid gap-4 md:grid-cols-2">
        {bundles.map(({ platform }) => {
          const on = assessment.platforms.includes(platform.id);
          const savedJewels = assessment.jewels.filter((j) => j.platform === platform.id).length;
          const qIds = platformQuestionIds.get(platform.id) ?? [];
          const savedAnswers = qIds.filter((id) => assessment.answers[id] !== undefined).length;
          const savedParts = [
            savedJewels > 0 ? `${savedJewels} crown jewel${savedJewels === 1 ? "" : "s"}` : "",
            savedAnswers > 0 ? `${savedAnswers} answer${savedAnswers === 1 ? "" : "s"}` : "",
          ].filter(Boolean);
          return (
            <Card key={platform.id} className={`transition-colors duration-150 ${on ? "border-ink!" : "[@media(hover:hover)]:hover:border-rule-2!"}`}>
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-[var(--color-accent)]"
                  checked={on}
                  onChange={(e) => togglePlatform(platform.id, e.target.checked)}
                />
                <span>
                  <span className="block font-display text-base font-semibold tracking-[-0.01em] text-ink">{platform.name}</span>
                  <span className="mt-1 block text-sm leading-relaxed text-muted">{platform.description}</span>
                </span>
              </label>
              {!on && savedParts.length > 0 && (
                <p className="mt-3 rounded-[var(--radius-control)] border border-rule bg-paper px-3 py-2 text-xs text-ink-2">
                  You still have {savedParts.join(" and ")} saved for {platform.name}; tick it again to include them.
                </p>
              )}
              {on && (platform.licenceTiers.length > 1 || platform.modules.some((m) => m.optional)) && (
                <div className="mt-5 space-y-4 border-t border-rule pt-4">
                  {platform.licenceTiers.length > 1 && (
                    <Field
                      label="Licence tier"
                      hint={
                        assessment.licence[platform.id]
                          ? undefined
                          : "Until you choose one, the report lists the licence each fix needs without saying whether you have it."
                      }
                    >
                      <select
                        className={inputClass}
                        value={assessment.licence[platform.id] ?? ""}
                        onChange={(e) =>
                          update((a) => {
                            const { [platform.id]: _previous, ...others } = a.licence;
                            void _previous;
                            return { licence: e.target.value ? { ...others, [platform.id]: e.target.value } : others };
                          })
                        }
                      >
                        <option value="">Select your licence tier…</option>
                        {platform.licenceTiers.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                  {platform.modules
                    .filter((m) => m.optional)
                    .map((m) => (
                      <label key={m.id} className="flex cursor-pointer items-start gap-3 text-sm">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
                          checked={assessment.modules[platform.id]?.includes(m.id) ?? false}
                          onChange={(e) => toggleModule(platform.id, m.id, e.target.checked)}
                        />
                        <span>
                          <span className="font-medium">Include {m.name}</span>
                          <span className="block text-muted">{m.description}</span>
                        </span>
                      </label>
                    ))}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </>
  );
}
