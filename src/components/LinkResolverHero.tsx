import { ClipboardPaste, Link2, Loader2, Search } from 'lucide-react';
import { useState } from 'react';

interface LinkResolverHeroProps {
  linkInput: string;
  onLinkInputChange: (val: string) => void;
  onResolveLink: (inputOverride?: string) => void;
  isResolving: boolean;
  errorMsg: string | null;
  sampleDramaIds: Array<{ id: string; title: string }>;
}

export function LinkResolverHero({
  linkInput,
  onLinkInputChange,
  onResolveLink,
  isResolving,
  errorMsg,
  sampleDramaIds,
}: LinkResolverHeroProps) {
  const [pasteNotice, setPasteNotice] = useState(false);

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        onLinkInputChange(text);
        setPasteNotice(true);
        setTimeout(() => setPasteNotice(false), 1500);
        if (
          !isResolving &&
          /(?:https?:\/\/|《|\d{10,}|hongguo|novelquickapp|changdunovel)/i.test(text)
        ) {
          onResolveLink(text);
        }
      }
    } catch {
      // Clipboard blocked in some iframe contexts; user can use Ctrl+V directly
    }
  };

  return (
    <section
      id="link-checker"
      className="relative overflow-hidden border-b border-white/8 bg-[#0E1118]"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,_rgba(225,29,72,0.12),_transparent_65%)]"
      />

      <div className="relative mx-auto max-w-[1320px] px-4 py-7 sm:px-6 sm:py-10 lg:px-8 lg:py-12">
        <div className="max-w-3xl">
          <h1 className="font-display text-xl leading-[1.45] tracking-tight text-white sm:text-3xl md:text-4xl sm:leading-[1.38] [text-wrap:balance]">
            ទាញយករឿងខ្លី Hongguo កម្រិត Full HD ពេញភាគ
          </h1>
          <p className="mt-2.5 text-[13px] leading-[1.75] text-slate-300 sm:mt-3 sm:text-base sm:leading-[1.75]">
            គាំទ្រ Link ឬអត្ថបទ Share ផ្ទាល់ពី App 红果免费短剧, វេបសាយ hongguoduanju.com, ឈ្មោះរឿង ឬ Series ID។
          </p>
        </div>

        {/* Integrated Link Command Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onResolveLink();
          }}
          className="mt-6 sm:mt-7"
        >
          <div className="flex flex-col gap-2.5 rounded-2xl border border-white/12 bg-[#121620] p-2 shadow-lg shadow-black/25 transition-colors focus-within:border-rose-500/70 sm:flex-row sm:items-center">
            <div className="relative flex-1 min-w-0">
              <Link2
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                value={linkInput}
                onChange={(e) => onLinkInputChange(e.target.value)}
                placeholder="បិទភ្ជាប់ Link Share ពី App 红果, ឈ្មោះរឿង ឬ Series ID..."
                aria-label="Hongguo URL or Series ID"
                className="h-11 w-full rounded-xl bg-transparent pl-10 pr-24 text-xs text-white placeholder:text-slate-400 focus:outline-none sm:text-sm"
              />
              <button
                type="button"
                onClick={handlePaste}
                className="absolute right-1.5 top-1/2 flex min-h-[34px] -translate-y-1/2 items-center gap-1.5 rounded-lg border border-white/10 bg-[#1A202E] px-2.5 py-1.5 text-[11px] text-slate-200 transition-colors hover:bg-[#232B3D] cursor-pointer whitespace-nowrap shrink-0 sm:px-3 sm:text-xs"
              >
                <ClipboardPaste className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{pasteNotice ? 'រួចរាល់' : 'បិទភ្ជាប់'}</span>
              </button>
            </div>

            <button
              type="submit"
              disabled={isResolving}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-rose-600 px-5 text-sm font-medium text-white shadow-sm shadow-rose-600/20 transition-colors hover:bg-rose-500 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0 sm:px-6"
            >
              {isResolving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>កំពុងឆែកភាគ...</span>
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" aria-hidden="true" />
                  <span>ឆែកភាគរឿង</span>
                </>
              )}
            </button>
          </div>

          {errorMsg && (
            <p className="mt-3 text-sm leading-relaxed text-rose-400" role="alert">
              {errorMsg}
            </p>
          )}

          {sampleDramaIds.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-2 text-xs text-slate-400">
              <span className="shrink-0">សាកល្បងឆែករហ័ស:</span>
              {sampleDramaIds.slice(0, 3).map((item, idx) => (
                <span key={item.id} className="inline-flex min-w-0 max-w-full items-center gap-2.5">
                  {idx > 0 && <span aria-hidden="true">·</span>}
                  <button
                    type="button"
                    onClick={() => {
                      const url = `https://hongguoduanju.com/detail?series_id=${item.id}`;
                      onLinkInputChange(url);
                      onResolveLink(url);
                    }}
                    className="max-w-[180px] sm:max-w-[220px] truncate text-slate-200 underline decoration-white/20 underline-offset-4 transition-colors hover:text-rose-400 hover:decoration-rose-400 cursor-pointer"
                  >
                    {item.title}
                  </button>
                </span>
              ))}
            </div>
          )}
        </form>
      </div>
    </section>
  );
}
