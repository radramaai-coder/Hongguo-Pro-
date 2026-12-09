import { Loader2, RefreshCw, Search, X } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import type { DramaSummary, RecommendationSection } from '../types/hongguo.ts';
import { fetchJsonWithRetry } from '../utils/http.ts';
import { DramaPoster } from './DramaPoster.tsx';

interface RecommendationsGridProps {
  sections: RecommendationSection[];
  isLoading: boolean;
  onRefresh: () => void;
  onSelectDrama: (seriesId: string) => void;
  selectedDramaId?: string;
}

export const RecommendationsGrid = memo(function RecommendationsGrid({
  sections,
  isLoading,
  onRefresh,
  onSelectDrama,
  selectedDramaId,
}: RecommendationsGridProps) {
  const [activeTab, setActiveTab] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<DramaSummary[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      setSearchError(null);
      return;
    }
    setIsSearching(true);
    setSearchError(null);
    try {
      const data = await fetchJsonWithRetry<{ items?: DramaSummary[] }>(
        `/api/hongguo/search?q=${encodeURIComponent(q)}`,
        { maxRetries: 2, fallbackError: 'មិនអាចស្វែងរកបានទេ។' }
      );
      setSearchResults(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'មិនអាចស្វែងរកបានទេ។');
    } finally {
      setIsSearching(false);
    }
  };

  const clearSearch = () => {
    setSearchQuery('');
    setSearchResults(null);
    setSearchError(null);
  };

  const visibleItems = useMemo(() => {
    if (searchResults !== null) return searchResults;
    if (activeTab === 'all') {
      const seen = new Set<string>();
      const merged: DramaSummary[] = [];
      for (const sec of sections) {
        for (const item of sec.items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
      }
      return merged;
    }
    const sec = sections.find((s) => s.id === activeTab);
    return sec ? sec.items : [];
  }, [sections, activeTab, searchResults]);

  return (
    <section id="recommendations" className="bg-[#0B0D12]">
      <div className="mx-auto max-w-[1320px] px-4 py-10 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="font-display text-xl leading-[1.45] tracking-tight text-white sm:text-2xl">
              រឿងណែនាំផ្ទាល់ពី Hongguo
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
              ចុចលើរឿងណាមួយដើម្បីឆែកភាគទាំងអស់ រូប Poster និងទាញយក Full HD ភ្លាមៗ
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <form onSubmit={handleSearch} className="relative flex min-w-[180px] flex-1 items-center sm:flex-initial">
              <Search
                className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ស្វែងរកឈ្មោះរឿងលើ Hongguo..."
                aria-label="Search dramas on Hongguo"
                className="h-11 w-full rounded-xl border border-white/10 bg-[#121620] pl-10 pr-9 text-xs text-white placeholder:text-slate-400 focus:border-rose-500 focus:outline-none sm:w-72"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Clear search"
                  className="absolute right-2.5 flex h-7 w-7 items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </form>

            <button
              type="button"
              onClick={handleSearch}
              disabled={isSearching}
              className="min-h-[44px] rounded-xl border border-white/10 bg-[#121620] px-4 text-xs text-white transition-colors hover:bg-[#1A202E] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              {isSearching ? 'កំពុងស្វែងរក...' : 'ស្វែងរក'}
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              aria-label="Refresh recommendations"
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/10 bg-[#121620] px-3.5 text-xs text-slate-300 transition-colors hover:bg-[#1A202E] hover:text-white disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>ធ្វើបច្ចុប្បន្នភាព</span>
            </button>
          </div>
        </div>

        {/* Category Filter Tabs */}
        {searchResults === null && sections.length > 0 && (
          <div className="mt-5 flex items-center gap-1 overflow-x-auto no-scrollbar rounded-xl border border-white/8 bg-[#121620] p-1 w-full sm:w-fit max-w-full">
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`min-h-[38px] rounded-lg px-4 py-1.5 text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'all'
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              ទាំងអស់
            </button>
            {sections.map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveTab(sec.id)}
                className={`min-h-[38px] rounded-lg px-4 py-1.5 text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === sec.id
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                {sec.title}
              </button>
            ))}
          </div>
        )}

        {searchResults !== null && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-white/8 pb-3 text-xs text-slate-300">
            <span className="tabular-nums">
              លទ្ធផលស្វែងរកសម្រាប់ “{searchQuery}” — រកឃើញ {searchResults.length} រឿង
            </span>
            <button
              type="button"
              onClick={clearSearch}
              className="text-rose-400 underline underline-offset-4 hover:text-rose-300 cursor-pointer"
            >
              ត្រឡប់ទៅរឿងណែនាំ
            </button>
          </div>
        )}

        {searchError && (
          <p className="mt-4 text-sm text-rose-400" role="alert">
            {searchError}
          </p>
        )}

        {/* Grid State */}
        {isLoading || isSearching ? (
          <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i} className="space-y-2.5">
                <div className="aspect-[3/4] w-full animate-pulse rounded-2xl bg-[#121620]" />
                <div className="h-4 w-4/5 animate-pulse rounded bg-[#121620]" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-[#121620]" />
              </div>
            ))}
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-white/8 bg-[#121620] p-10 text-center">
            <Loader2 className="mx-auto mb-3 h-6 w-6 text-slate-500 hidden" />
            <p className="text-sm text-slate-300">
              មិនទាន់មានទិន្នន័យរឿងសម្រាប់បង្ហាញទេ។
            </p>
            <button
              type="button"
              onClick={searchResults !== null ? clearSearch : onRefresh}
              className="mt-4 min-h-[44px] rounded-xl bg-rose-600 px-5 py-2 text-xs text-white hover:bg-rose-500 cursor-pointer"
            >
              ទាញយកទិន្នន័យឡើងវិញ
            </button>
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-2 gap-4 sm:gap-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {visibleItems.map((drama) => {
              const isSelected = selectedDramaId === drama.id;
              return (
                <button
                  key={drama.id}
                  type="button"
                  onClick={() => onSelectDrama(drama.id)}
                  className={`card-contain group flex flex-col text-left transition-transform duration-150 hover:-translate-y-0.5 cursor-pointer ${
                    isSelected ? 'opacity-100' : 'opacity-95 hover:opacity-100'
                  }`}
                >
                  <div
                    className={`relative aspect-[3/4] w-full overflow-hidden rounded-2xl border bg-[#121620] transition-colors ${
                      isSelected
                        ? 'border-rose-500 ring-2 ring-rose-500/30'
                        : 'border-white/8 group-hover:border-white/25'
                    }`}
                  >
                    <DramaPoster
                      src={drama.coverUrl}
                      alt={drama.title}
                      title={drama.title}
                      className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/92 via-black/45 to-transparent" />
                    <div className="absolute inset-x-2.5 bottom-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-100 tabular-nums sm:inset-x-3">
                      <span className="truncate">
                        {drama.rightText || (drama.episodeCount ? `${drama.episodeCount} ភាគ` : 'Hongguo')}
                      </span>
                      {drama.heatText && (
                        <span className="max-w-[48%] shrink-0 truncate text-rose-300">
                          {drama.heatText}
                        </span>
                      )}
                    </div>
                  </div>

                  <h3 className="mt-2.5 line-clamp-2 text-sm leading-[1.55] text-white group-hover:text-rose-400 transition-colors">
                    {drama.title}
                  </h3>

                  <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-400 truncate">
                    {drama.tags.length > 0 ? (
                      <span className="truncate">{drama.tags.slice(0, 2).join(' · ')}</span>
                    ) : (
                      <span>Full HD · All Episodes</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
});
