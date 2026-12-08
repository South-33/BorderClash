'use client';

import { useState, useEffect, useRef, useLayoutEffect, useMemo, useCallback } from 'react';
import { flushSync } from 'react-dom';
import { Swords, Handshake, Heart, Landmark, Globe, Camera, Calendar, AlertTriangle, FileText } from 'lucide-react';
import type { BorderClashData, CurrentSummary, NewsArticle, Perspective, TimelineEvent } from '@/lib/dashboard-data';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import React from 'react';
import { TRANSLATIONS, KH_MONTHS, TH_MONTHS_SHORT, type Lang } from './translations';
import { useCascadeLayout } from '@/app/hooks/useCascadeLayout';
import {
  getResearchTimerPhase,
  RESEARCH_OVERDUE_CHECK_MS,
  RESEARCH_RUNNING_CHECK_MS,
  RESEARCH_RUNNING_GRACE_SECONDS,
} from '@/app/research-timing';
import { getLocalizedStyleIssue, isValidLocalizedText, normalizeLocalizedDigits } from '@/lib/localized-display';

const DASHBOARD_TIME_ZONE = 'Asia/Phnom_Penh';
type ViewMode = 'ANALYSIS' | 'TIMELINE' | 'GUIDE';
type DashboardNewsArticle = NewsArticle & {
  isVerified?: boolean;
};
type DashboardIconProps = React.SVGProps<SVGSVGElement> & {
  size?: number;
  strokeWidth?: number;
};
type TimelineVirtualItem =
  | { type: 'header'; date: string; eventsInDate: number }
  | { type: 'event'; date: string; event: TimelineEvent; eventIndex: number };
const EMPTY_TIMELINE_EVENTS: TimelineEvent[] = [];
const TIMELINE_IMPORTANCE_THRESHOLD = 70;

let timelineCache: { version: string; promise: Promise<TimelineEvent[]> } | null = null;

const loadTimeline = (version: string) => {
  if (timelineCache?.version === version) return timelineCache.promise;

  const promise = fetch(`/data/timeline.json?v=${encodeURIComponent(version)}`, {
    cache: 'force-cache',
  })
    .then((response) => {
      if (!response.ok) throw new Error(`Timeline fetch failed: ${response.status}`);
      return response.json() as Promise<TimelineEvent[]>;
    })
    .catch((error) => {
      if (timelineCache?.version === version) timelineCache = null;
      throw error;
    });

  timelineCache = { version, promise };
  return promise;
};

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

const waitForPaint = async () => {
  await nextFrame();
  await nextFrame();
};

const waitForOpacity = (element: HTMLElement | null, target: number, timeoutMs = 300) => {
  if (!element) return Promise.resolve();

  const atTarget = () => Math.abs(Number.parseFloat(getComputedStyle(element).opacity || '1') - target) <= 0.01;
  if (atTarget()) return Promise.resolve();

  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      element.removeEventListener('transitionend', onTransitionEnd);
      window.clearTimeout(timeoutId);
      resolve();
    };
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === element && event.propertyName === 'opacity' && atTarget()) finish();
    };
    const timeoutId = window.setTimeout(finish, timeoutMs);

    element.addEventListener('transitionend', onTransitionEnd);
    requestAnimationFrame(() => {
      if (atTarget()) finish();
    });
  });
};

const localizedText = (
  lang: Lang,
  english: string | undefined | null,
  thai?: string | null,
  khmer?: string | null,
) => {
  if (lang === 'th' && isValidLocalizedText(thai, 'th') && !getLocalizedStyleIssue(thai, 'th', english)) return normalizeLocalizedDigits(thai);
  if (lang === 'kh' && isValidLocalizedText(khmer, 'kh') && !getLocalizedStyleIssue(khmer, 'kh', english)) return normalizeLocalizedDigits(khmer);
  return english ? normalizeLocalizedDigits(english) : '';
};

const localizedArray = (
  lang: Lang,
  english: string[] | undefined | null,
  thai?: string[] | null,
  khmer?: string[] | null,
) => {
  const base = english || [];
  if (lang === 'th' && Array.isArray(thai) && thai.length === base.length && thai.every((item, index) => isValidLocalizedText(item, 'th') && !getLocalizedStyleIssue(item, 'th', base[index]))) {
    return thai.map(normalizeLocalizedDigits);
  }
  if (lang === 'kh' && Array.isArray(khmer) && khmer.length === base.length && khmer.every((item, index) => isValidLocalizedText(item, 'kh') && !getLocalizedStyleIssue(item, 'kh', base[index]))) {
    return khmer.map(normalizeLocalizedDigits);
  }
  return base.map(normalizeLocalizedDigits);
};


// --- Client Error Boundary ---
class DashboardErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; retryCount: number }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, retryCount: 0 };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error('[DashboardErrorBoundary] Caught error:', error.message);
  }

  componentDidMount() {
    // Auto-retry every 30 seconds when in error state
    this.startAutoRetry();
  }

  componentDidUpdate(_: Readonly<{ children: React.ReactNode }>, prevState: { hasError: boolean }) {
    if (this.state.hasError && !prevState.hasError) {
      this.startAutoRetry();
    }
  }

  startAutoRetry = () => {
    if (this.state.hasError) {
      setTimeout(() => {
        this.setState((prev) => ({ hasError: false, retryCount: prev.retryCount + 1 }));
      }, 30000); // Retry every 30 seconds
    }
  };

  handleRetry = () => {
    this.setState((prev) => ({ hasError: false, retryCount: prev.retryCount + 1 }));
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-riso-paper p-8">
          <div className="max-w-lg w-full text-center">
            <div className="mb-8">
              <div className="inline-flex items-center justify-center w-20 h-20 bg-riso-ink/10 rounded-full mb-4">
                <svg xmlns="http://www.w3.org/2000/svg" className="w-10 h-10 text-riso-ink/60" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <h1 className="font-display text-4xl md:text-5xl text-riso-ink uppercase tracking-wider">
                Scheduled Maintenance
              </h1>
            </div>
            <div className="bg-riso-ink/5 border border-riso-ink/20 p-6 mb-6">
              <p className="font-mono text-sm md:text-base text-riso-ink/80 leading-relaxed mb-4">
                We’re performing routine maintenance on our data systems.
                The dashboard will be back online shortly.
              </p>
              <div className="flex items-center justify-center gap-2 text-riso-ink/60">
                <div className="w-2 h-2 bg-yellow-500 rounded-full animate-pulse"></div>
                <span className="font-mono text-xs uppercase tracking-wider">Auto-retrying in 30s...</span>
              </div>
            </div>
            <p className="font-mono text-xs text-riso-ink/50 mb-6 uppercase tracking-wider">
              Expected Resolution: Within a few hours
            </p>
            <button
              onClick={this.handleRetry}
              className="inline-flex items-center gap-2 px-6 py-3 bg-riso-ink text-riso-paper font-mono font-bold uppercase tracking-wider hover:bg-riso-ink/80 transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Check Now
            </button>
            <p className="mt-8 font-mono text-[10px] text-riso-ink/30 uppercase">
              BorderClash Conflict Monitor
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// --- Icon Components ---
const IconBase = ({ children, className = "", ...props }: React.SVGProps<SVGSVGElement> & { children: React.ReactNode }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    {children}
  </svg>
);

const Crosshair = (props: React.SVGProps<SVGSVGElement>) => (
  <IconBase {...props}>
    <circle cx="12" cy="12" r="10" />
    <line x1="22" y1="12" x2="18" y2="12" />
    <line x1="22" y1="12" x2="18" y2="12" />
    <line x1="6" y1="12" x2="2" y2="12" />
    <line x1="12" y1="6" x2="12" y2="2" />
    <line x1="12" y1="22" x2="12" y2="18" />
  </IconBase>
);

const XIcon = (props: React.SVGProps<SVGSVGElement>) => (
  <IconBase {...props}>
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </IconBase>
);


const RefreshCw = (props: React.SVGProps<SVGSVGElement>) => (
  <IconBase {...props}>
    <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
    <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
    <path d="M16 21h5v-5" />
  </IconBase>
);

const Gear = ({ size, ...props }: DashboardIconProps) => (
  <IconBase width={size} height={size} {...props}>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </IconBase>
);

const Scale = ({ size, ...props }: DashboardIconProps) => (
  <IconBase width={size} height={size} {...props}>
    <path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" />
    <path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z" />
    <path d="M7 21h10" />
    <path d="M12 3v18" />
    <path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2" />
  </IconBase>
);

const CheckCircle = (props: React.SVGProps<SVGSVGElement>) => (
  <IconBase {...props}>
    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
    <polyline points="22 4 12 14.01 9 11.01" />
  </IconBase>
);

const ScanEye = (props: React.SVGProps<SVGSVGElement>) => (
  <IconBase {...props}>
    <path d="M3 7V5a2 2 0 0 1 2-2h2" />
    <path d="M17 3h2a2 2 0 0 1 2 2v2" />
    <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
    <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
    <circle cx="12" cy="12" r="1" />
    <path d="M18.944 12.33a1 1 0 0 0 0-.66 7.5 7.5 0 0 0-13.888 0 1 1 0 0 0 0 .66 7.5 7.5 0 0 0 13.888 0" />
  </IconBase>
);

// Custom Timeline Icon (Hourglass)
const TimelineIcon = ({ size = 24, strokeWidth = 2, className = "", ...props }: DashboardIconProps) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    {...props}
  >
    <path d="M12 12L7.72711 8.43926C7.09226 7.91022 6.77484 7.6457 6.54664 7.32144C6.34444 7.03413 6.19429 6.71354 6.10301 6.37428C6 5.99139 6 5.57819 6 4.7518V2M12 12L16.2729 8.43926C16.9077 7.91022 17.2252 7.6457 17.4534 7.32144C17.6556 7.03413 17.8057 6.71354 17.897 6.37428C18 5.99139 18 5.57819 18 4.7518V2M12 12L7.72711 15.5607C7.09226 16.0898 6.77484 16.3543 6.54664 16.6786C6.34444 16.9659 6.19429 17.2865 6.10301 17.6257C6 18.0086 6 18.4218 6 19.2482V22M12 12L16.2729 15.5607C16.9077 16.0898 17.2252 16.3543 17.4534 16.6786C17.6556 16.9659 17.8057 17.2865 17.897 17.6257C18 18.0086 18 18.4218 18 19.2482V22M4 2H20M4 22H20" />
  </svg>
);

// Custom Report/Analysis Icon (Newspaper)
const ReportIcon = ({ size = 24, strokeWidth = 1.5, className = "", ...props }: DashboardIconProps) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M12 7.5h1.5m-1.5 3h1.5m-7.5 3h7.5m-7.5 3h7.5m3-9h3.375c.621 0 1.125.504 1.125 1.125V18a2.25 2.25 0 0 1-2.25 2.25M16.5 7.5V18a2.25 2.25 0 0 0 2.25 2.25M16.5 7.5V4.875c0-.621-.504-1.125-1.125-1.125H4.125C3.504 3.75 3 4.254 3 4.875V18a2.25 2.25 0 0 0 2.25 2.25h13.5M6 7.5h3v3H6v-3Z" />
  </svg>
);

// Custom Guide Icon (Open Book)
const GuideIcon = ({ size = 24, strokeWidth = 1.5, className = "", ...props }: DashboardIconProps) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    {...props}
  >
    <path d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25" />
  </svg>
);


// Constants and Translations moved to ./translations.ts


// --- Reusable Components ---
const Card = ({ children, className = "", title, icon: Icon, loading = false }: {
  children: React.ReactNode;
  className?: string;
  title?: React.ReactNode;
  icon?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  loading?: boolean;
}) => {
  // When h-full is used, we need flex layout to properly distribute space
  const isFlexLayout = className.includes('h-full');

  return (
    <div className={`bg-riso-paper rough-border p-4 relative overflow-hidden ${isFlexLayout ? 'flex flex-col' : ''} ${className}`}>
      {loading && (
        <div className="absolute inset-0 bg-riso-ink/5 z-10 flex items-center justify-center">
          <div className="flex flex-col items-center">
            <RefreshCw className="w-8 h-8 text-riso-ink animate-spin mb-2" />
            <span className="font-mono text-xs uppercase tracking-widest">Updating Data Stream...</span>
          </div>
        </div>
      )}
      {(title || Icon) && (
        <div className="card-header flex items-center justify-between mb-4 border-b-2 border-riso-ink/20 pb-2 flex-shrink-0">
          <h3 className="font-display uppercase text-2xl tracking-wide text-riso-ink">{title}</h3>
          {Icon && <Icon className="w-6 h-6 text-riso-ink" />}
        </div>
      )}
      {isFlexLayout ? (
        <div className="flex-1 flex flex-col min-h-0">
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
};

// Expandable News Article Component
const NewsItem = ({ article, perspective, lang = 'en', now }: {
  article: DashboardNewsArticle;
  perspective: 'thailand' | 'cambodia';
  lang?: 'en' | 'th' | 'kh';
  now: number;
}) => {
  const borderColor = perspective === 'thailand' ? 'border-[#241D4F]' : 'border-[#032EA1]';

  const t = TRANSLATIONS[lang as Lang] || TRANSLATIONS.en;
  // Format relative time with fallback: if publishedAt is in the future or very recent, use fetchedAt
  const formatRelativeTime = (publishedAt: number | undefined, fetchedAt: number) => {
    // Check if publishedAt would result in "Just now" (future date or < 1 min ago)
    const publishedDiff = publishedAt ? now - publishedAt : -1;
    const publishedMinutes = Math.floor(publishedDiff / 60000);

    // If publishedAt is missing, in the future, or would show "Just now", use fetchedAt instead
    const timestamp = (!publishedAt || publishedMinutes < 1) ? fetchedAt : publishedAt;

    const diff = now - timestamp;
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 3600000 / 24);

    if (days > 0) {
      const remainingHours = hours % 24;
      return `${days}d ${remainingHours}h ago`;
    }
    if (hours > 0) return `${hours}h ago`;
    if (minutes > 0) return `${minutes}m ago`;
    return t.justNow;
  };

  return (
    <li
      className="dashboard-news-item group relative border-b border-riso-ink/15 hover:bg-riso-ink/[0.02] transition-colors cursor-pointer last:border-0"
      onClick={() => article.sourceUrl && window.open(article.sourceUrl, '_blank')}
    >
      <div className="flex">
        {/* Subtle Accent Bar - Always on, but light */}
        <div className={`w-[2px] self-stretch ${borderColor} opacity-30 group-hover:opacity-100 transition-opacity`}></div>

        <div className="dashboard-news-item-content flex-1 py-2 px-3 xl:py-2.5 xl:px-4">
          {/* Metadata Row - Condensed */}
          <div className="flex items-center justify-between mb-1">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-riso-ink/50">
                {article.source}
              </span>
              {article.isVerified && <CheckCircle className="w-2.5 h-2.5 text-riso-ink/20" />}
            </div>
            <span className="text-[9px] font-mono text-riso-ink/30 uppercase" suppressHydrationWarning>
              {formatRelativeTime(article.publishedAt, article.fetchedAt)}
            </span>
          </div>

          {/* Headline */}
          <h5 className="dashboard-news-item-title text-[13px] xl:text-[15px] font-bold leading-tight tracking-tight text-riso-ink transition-colors">
            {localizedText(lang as Lang, article.titleEn || article.title, article.titleTh, article.titleKh)}
          </h5>

          {/* Minimal Stats Row - Always Visible */}
          <div className="dashboard-news-score flex items-center gap-3 mt-1.5 transition-opacity">
            <div className="flex items-center gap-2 flex-1">
              <span className="text-[9px] font-mono font-bold uppercase tracking-widest opacity-25">{t.credibility}</span>
              <div className="flex-1 h-[2px] bg-riso-ink/5">
                <div
                  className={`h-full ${(article.credibility ?? 50) >= 70 ? 'bg-green-600' : (article.credibility ?? 50) >= 40 ? 'bg-yellow-500' : 'bg-red-500'}`}
                  style={{ width: `${article.credibility ?? 50}%` }}
                />
              </div>
            </div>
            <span className="text-[10px] font-mono text-riso-ink/30">{article.credibility ?? 50}%</span>
          </div>

        </div>
      </div>
    </li>

  );
};

// Category Filter Editorial Tabs
const CategoryFilter = ({
  selected,
  onChange,
  lang = 'en'
}: {
  selected: string | null;
  onChange: (cat: string | null) => void;
  lang?: 'en' | 'th' | 'kh';
}) => {
  const categories = [
    { key: null, label: TRANSLATIONS[lang as Lang].all },
    { key: 'military', label: TRANSLATIONS[lang as Lang].cat_military },
    { key: 'political', label: TRANSLATIONS[lang as Lang].cat_political },
    { key: 'humanitarian', label: TRANSLATIONS[lang as Lang].cat_humanitarian },
    { key: 'diplomatic', label: TRANSLATIONS[lang as Lang].cat_diplomatic },
  ];

  return (
    <div className="flex items-center justify-between px-4 pt-1 border-b border-riso-ink/10">
      <div className="flex gap-3">
        {categories.map(cat => (
          <button
            key={cat.key || 'all'}
            onClick={() => onChange(cat.key)}
            className={`dashboard-news-filter-tab pb-1.5 text-[10px] font-mono font-bold uppercase tracking-widest transition-colors ${selected === cat.key
                ? `text-riso-ink border-b-2 border-riso-ink`
                : 'text-riso-ink/65 hover:text-riso-ink border-b-2 border-transparent'
              }`}
          >
            {cat.label}
          </button>
        ))}
      </div>
    </div>
  );
};

// Intelligence Log Component - Editorial Feed
const IntelligenceLog = ({
  articles,
  perspective,
  lang = 'en',
  now,
}: {
  articles: DashboardNewsArticle[];
  perspective: 'thailand' | 'cambodia';
  lang?: 'en' | 'th' | 'kh';
  now: number;
}) => {
  const t = TRANSLATIONS[lang as Lang];
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const feedScrollRef = useRef<HTMLDivElement>(null);
  const articleVersion = `${articles?.[0]?._id ?? 'none'}:${articles?.length ?? 0}`;

  useLayoutEffect(() => {
    if (feedScrollRef.current) feedScrollRef.current.scrollTop = 0;
  }, [categoryFilter, articleVersion]);

  const filteredArticles = (articles?.filter(a =>
    categoryFilter ? a.category === categoryFilter : true
  ) || []).sort((a, b) => {
    const timeA = a.publishedAt || a.fetchedAt;
    const timeB = b.publishedAt || b.fetchedAt;
    return timeB - timeA;
  });

  return (
    <div className="flex flex-col flex-1 min-h-0 border border-riso-ink/20">
      <div className="flex flex-col flex-1 min-h-0">
        <CategoryFilter
          selected={categoryFilter}
          onChange={setCategoryFilter}
          lang={lang}
        />

        {/* Scrollable Feed */}
        <div ref={feedScrollRef} className="flex-1 max-h-[220px] xl:max-h-[350px] overflow-y-auto scrollbar-thin">
          {filteredArticles.length > 0 ? (
            <ul className="pr-1">
              {filteredArticles.map((article) => (
                <NewsItem
                  key={article._id}
                  article={article}
                  perspective={perspective}
                  lang={lang}
                  now={now}
                />
              ))}
            </ul>
          ) : (
            <div className="h-full flex items-center justify-center opacity-40 text-center py-8">
              <p className="text-[11px] font-mono tracking-widest uppercase">
                {categoryFilter ? (
                  <>
                    {t.noArticlesFiltered} <span className="opacity-50">[{categoryFilter}]</span>
                  </>
                ) : t.noArticles}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// Auto-scrolling Label Component that checks overflow on resize/zoom
const AutoScrollLabel = ({ text, className = "", fontSizeClass = "text-[10px]" }: { text: string, className?: string, fontSizeClass?: string }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLSpanElement>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);

  useLayoutEffect(() => {
    const checkOverflow = () => {
      if (containerRef.current && ghostRef.current) {
        // Ghost width (text content) > Container visible width
        // We subtract a tiny buffer (e.g. 2px) to prevent sub-pixel jitter
        const hasOverflow = ghostRef.current.offsetWidth > containerRef.current.clientWidth;
        setIsOverflowing(hasOverflow);
      }
    };

    // Check immediately
    checkOverflow();

    // Check whenever the container is resized (e.g. window resize, zoom in/out)
    const observer = new ResizeObserver(checkOverflow);
    if (containerRef.current) {
      observer.observe(containerRef.current);
    }

    return () => observer.disconnect();
  }, [text]);

  return (
    <div
      ref={containerRef}
      className={`flex-1 min-w-0 overflow-hidden relative h-8 flex items-center ${className}`}
      title={text}
    >
      {/* Ghost element for precise measurement - hidden but functionally identical in styling */}
      <span
        ref={ghostRef}
        className={`absolute invisible whitespace-nowrap ${fontSizeClass} font-mono pointer-events-none px-1.5`}
        aria-hidden="true"
        data-no-cap="true"
        style={{ maxWidth: 'none' }}
      >
        {text}
      </span>

      {isOverflowing ? (
        <>
          {/* Marquee Container */}
          <div className="animate-marquee items-center cursor-help inline-flex" data-no-cap="true">
            <span className={`${fontSizeClass} font-mono whitespace-nowrap mr-8`}>{text}</span>
            <span className={`${fontSizeClass} font-mono whitespace-nowrap mr-8`}>{text}</span>
            <span className={`${fontSizeClass} font-mono whitespace-nowrap mr-8`}>{text}</span>
            <span className={`${fontSizeClass} font-mono whitespace-nowrap mr-8`}>{text}</span>
          </div>
          {/* Edge Fades */}
          <div className="absolute left-0 top-0 bottom-0 w-2 bg-gradient-to-r from-[#f8f5e6] to-transparent mix-blend-multiply pointer-events-none"></div>
          <div className="absolute right-0 top-0 bottom-0 w-2 bg-gradient-to-l from-[#f8f5e6] to-transparent mix-blend-multiply pointer-events-none"></div>
        </>
      ) : (
        <div className="w-full text-center px-1.5 min-w-0">
          <span className={`block whitespace-nowrap truncate cursor-help ${fontSizeClass} font-mono`}>
            {text}
          </span>
        </div>
      )}
    </div>
  );
};

// Compact single-line source attribution with optional inline expansion
const NarrativeSourceLine = ({
  sources,
  fallback,
}: {
  sources?: string[];
  fallback: string;
}) => {
  const [expanded, setExpanded] = useState(false);
  const list = (sources || []).filter(Boolean);
  if (list.length === 0) {
    return <p className="dashboard-side-narrative-source text-right text-[10px] font-mono mt-1">&mdash; {fallback}</p>;
  }
  const visible: string[] = [list[0]];
  if (list.length > 1 && (list[0].length + list[1].length + 3) <= 36) {
    visible.push(list[1]);
  }
  const hidden = list.slice(visible.length);
  const fullText = list.join(' · ');

  if (hidden.length === 0) {
    return <p className="dashboard-side-narrative-source text-right text-[10px] font-mono mt-1">&mdash; {fullText}</p>;
  }

  return (
    <div className="mt-1.5">
      <div className="dashboard-side-narrative-source flex items-center justify-end gap-1.5 text-right text-[10px] font-mono">
        <span className="truncate" title={expanded ? undefined : fullText}>
          &mdash; {visible.join(' · ')}
        </span>
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          title={expanded ? 'Hide additional sources' : `Show ${hidden.length} more sources`}
          className={`flex-shrink-0 inline-grid place-items-center px-1.5 py-0.5 border text-[9.5px] leading-none tabular-nums transition-colors duration-150 ease-out active:translate-y-px cursor-pointer ${
            expanded
              ? 'bg-riso-ink text-riso-paper border-riso-ink'
              : 'bg-riso-ink/[0.04] text-riso-ink/75 border-riso-ink/25 hover:border-riso-ink/80 hover:bg-riso-ink/10 hover:text-riso-ink'
          }`}
        >
          <span className={`col-start-1 row-start-1 transition-opacity duration-150 ${expanded ? 'opacity-0' : 'opacity-100'}`} aria-hidden={expanded}>
            +{hidden.length}
          </span>
          <span className={`col-start-1 row-start-1 transition-opacity duration-150 ${expanded ? 'opacity-100' : 'opacity-0'}`} aria-hidden={!expanded}>
            −
          </span>
        </button>
      </div>
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-250 ease-[cubic-bezier(0.25,1,0.5,1)] ${
          expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        }`}
        aria-hidden={!expanded}
      >
        <div className="overflow-hidden">
          <p className="pt-1 text-right font-mono text-[10px] leading-relaxed text-riso-ink/65">
            {hidden.join(' · ')}
          </p>
        </div>
      </div>
    </div>
  );
};

// Military Intensity Gauge - Enhanced with territorial context and AI rationale
const MilitaryIntensityGauge = ({
  intensity,
  posture,
  postureLabel,
  postureLabelTh,
  postureLabelKh,
  postureRationale,
  postureRationaleTh,
  postureRationaleKh,
  lang = 'en'
}: {
  intensity: number;
  posture: "PEACEFUL" | "DEFENSIVE" | "ESCALATED" | "AGGRESSIVE" | undefined;
  postureLabel?: string;
  postureLabelTh?: string;
  postureLabelKh?: string;
  postureRationale?: string;
  postureRationaleTh?: string;
  postureRationaleKh?: string;
  lang?: 'en' | 'th' | 'kh';
}) => {
  const [showAnalysis, setShowAnalysis] = useState(false);
  const t = TRANSLATIONS[(lang as Lang) || 'en'];
  const displayIntensity = intensity ?? 50;
  const displayPosture = posture ?? "DEFENSIVE";

  const displayLabel = localizedText(lang as Lang, postureLabel, postureLabelTh, postureLabelKh);
  const displayRationale = localizedText(lang as Lang, postureRationale, postureRationaleTh, postureRationaleKh);

  const postureBgColors: Record<string, string> = {
    PEACEFUL: 'bg-green-600/10 border-green-600/30',
    DEFENSIVE: 'bg-yellow-500/10 border-yellow-500/30',
    ESCALATED: 'bg-orange-500/10 border-orange-500/30',
    AGGRESSIVE: 'bg-red-500/10 border-red-500/30',
  };

  return (
    <div className="dashboard-military-gauge mb-4">
      {/* Title and Intensity Number Row */}
      <div className="dashboard-gauge-title flex items-center justify-between mb-2">
        <h4 className="dashboard-gauge-copy font-mono text-[12px] font-bold uppercase opacity-60">{t.postureGaugeTitle || t.militaryIntensity}</h4>
        <span className="dashboard-gauge-score font-mono text-[10px] font-bold opacity-80">{displayIntensity}/100</span>
      </div>

      {/* Gradient Gauge Bar */}
      {/* Segmented LCD-style Gauge Bar */}
      <div className="dashboard-gauge-bar relative h-8 bg-riso-ink/5 border border-riso-ink/20 flex gap-[2px] p-[2px]">
        {/* 20 Segments (5% each for even split) */}
        {Array.from({ length: 20 }).map((_, i) => {
          const threshold = (i + 1) * 5;
          const isActive = displayIntensity >= threshold;

          // Use inline styles to avoid Tailwind purging issues in production
          // Color hex values: Green #188d45, Yellow #eab308, Orange #ea580c, Red #dc2626
          let color = '';
          if (threshold <= 30) color = '#188d45';      // Green
          else if (threshold <= 55) color = '#eab308'; // Yellow
          else if (threshold < 70) color = '#ea580c';  // Orange
          else color = '#dc2626';                       // Red

          return (
            <div
              key={i}
              className="flex-1 transition-all duration-300"
              style={{
                backgroundColor: color,
                opacity: isActive ? 1 : 0.2
              }}
            />
          );
        })}


      </div>

      <div className="dashboard-gauge-controls flex items-center gap-2 mt-2">
        {/* Low Key Tactical Label */}
        <div className={`dashboard-gauge-chip dashboard-gauge-copy flex-shrink-0 h-8 flex items-center justify-center px-3 border text-[12px] font-mono font-bold uppercase tracking-widest transition-colors duration-300 ${displayPosture === 'PEACEFUL' ? 'text-[#188d45] border-[#188d45]/30' :
          displayPosture === 'DEFENSIVE' ? 'text-[#ca8a04] border-[#ca8a04]/30' :
            displayPosture === 'ESCALATED' ? 'text-[#ea580c] border-[#ea580c]/30' :
              'text-[#b91c1c] border-[#b91c1c]/30'
          }`}>
          {displayPosture === 'PEACEFUL' ? t.peaceful : displayPosture === 'AGGRESSIVE' ? t.aggressive : displayPosture === 'ESCALATED' ? t.escalated : t.defensive}
        </div>

        {/* Unified Label - Dynamic Width with Auto-Scroll if Overflowing */}
        {displayLabel && (
          <AutoScrollLabel
            text={displayLabel}
            className={`dashboard-gauge-label border ${postureBgColors[displayPosture]}`}
            fontSizeClass="dashboard-gauge-copy text-[12px]"
          />
        )}

        {/* Dedicated Analysis Toggle Button */}
        {displayRationale && (
          <button
            onClick={() => setShowAnalysis(!showAnalysis)}
            className={`dashboard-gauge-button
              ml-auto flex-shrink-0 h-8 flex items-center gap-1.5 px-4 border 
              font-mono uppercase transition-all duration-100 ease-out active:translate-y-px
              dashboard-gauge-copy text-[12px]
              ${showAnalysis
                ? 'bg-riso-ink text-riso-paper border-riso-ink'
                : 'bg-riso-ink/5 text-riso-ink border-riso-ink/30 hover:border-riso-ink/100 hover:bg-riso-ink/10'}
            `}
          >
            <span className="font-bold tracking-wider">{t.postureRationale}</span>
            <span
              className="dashboard-gauge-chevron text-[16px] transition-transform duration-300"
              style={{
                display: 'inline-block',
                lineHeight: '1',
                transform: showAnalysis ? 'rotate(90deg)' : 'rotate(180deg)'
              }}
            >&rsaquo;</span>
          </button>
        )}
      </div>

      {/* AI Rationale (collapsible with smooth animation) */}
      <div
        className={`grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.25,1,0.5,1)] ${showAnalysis ? 'grid-rows-[1fr] mt-0' : 'grid-rows-[0fr] mt-0'}`}
      >
        <div className="overflow-hidden">
          {displayRationale && (
            <div className="mt-2 p-3 bg-riso-ink/5 border-l-4 border-l-riso-ink border-y border-r border-y-riso-ink/10 border-r-riso-ink/10">
              <p className="dashboard-gauge-copy font-mono text-[12px] text-justify leading-relaxed">
                {displayRationale}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};


// Hacker Scramble Effect Component
const HackerScramble = ({ className = "" }: { className?: string }) => {
  const [text, setText] = useState("00:00");
  const chars = "0123456789";

  useEffect(() => {
    const interval = setInterval(() => {
      setText(
        Array(2).fill(0).map(() => chars[Math.floor(Math.random() * chars.length)]).join('') + ":" +
        Array(2).fill(0).map(() => chars[Math.floor(Math.random() * chars.length)]).join('')
      );
    }, 50);
    return () => clearInterval(interval);
  }, []);

  return <span className={`font-mono ${className}`}>{text}</span>;
};

const formatCountdown = (seconds: number): React.ReactNode => {
  const overdue = seconds < 0;
  const absoluteSeconds = Math.abs(seconds);
  const h = Math.floor(absoluteSeconds / 3600);
  const m = Math.floor((absoluteSeconds % 3600) / 60);
  const s = absoluteSeconds % 60;
  const pad = (n: number) => n < 10 ? `0${n}` : String(n);

  if (absoluteSeconds >= 3600) {
    return (
      <>
        {overdue ? '+' : ''}{h}:{pad(m)}<span className="text-[0.6em] opacity-80">:{pad(s)}</span>
      </>
    );
  }
  return <>{overdue ? '+' : ''}{pad(m)}:{pad(s)}</>;
};

const AutoScanCountdown = ({
  researchState,
  pausedLabel,
  runningLabel,
}: {
  researchState: BorderClashData['researchState'];
  pausedLabel: string;
  runningLabel: string;
}) => {
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  useEffect(() => {
    if (!researchState?.lastResearchAt || researchState.paused || researchState.status === 'syncing') {
      return;
    }

    const update = () => {
      const now = Date.now();
      const intervalMs = researchState.intervalHours && researchState.intervalHours > 0
        ? researchState.intervalHours * 60 * 60 * 1000
        : 12 * 60 * 60 * 1000;
      const target = researchState.nextRunAt ?? (researchState.lastResearchAt + intervalMs);
      setRemainingSeconds(Math.floor((target - now) / 1000));
    };

    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [
    researchState?.intervalHours,
    researchState?.lastResearchAt,
    researchState?.nextRunAt,
    researchState?.paused,
    researchState?.status,
  ]);

  if (researchState?.paused) return <span className="text-yellow-600">{pausedLabel}</span>;
  if (researchState?.status === 'syncing') return <span className="animate-pulse text-riso-accent">{runningLabel}</span>;
  if (remainingSeconds === null) return <HackerScramble />;
  const timerPhase = getResearchTimerPhase(remainingSeconds);
  if (timerPhase.phase === 'running') {
    return <span className="animate-pulse text-riso-accent">{runningLabel}</span>;
  }
  if (timerPhase.phase === 'overdue') {
    return <span className="text-riso-accent">+{formatCountdown(timerPhase.seconds)}</span>;
  }
  return formatCountdown(timerPhase.seconds);
};

// --- Main Application ---
interface DashboardClientProps {
  initialData: BorderClashData;
}



function DashboardClientInner({ initialData }: DashboardClientProps) {
  const [clockNow, setClockNow] = useState(initialData.snapshotAt);
  const [requestedLang, setRequestedLang] = useState<Lang | null>(null);

  // Always start with ANALYSIS for SSR hydration, then sync from hash on client mount
  const [viewMode, setViewModeRaw] = useState<ViewMode>('ANALYSIS');
  const [isViewTransitioning, setIsViewTransitioning] = useState(false);
  const [shouldFetchFullTimeline, setShouldFetchFullTimeline] = useState(false);
  const hasInitializedFromHash = useRef(false);
  const hasAutoScrolledTimeline = useRef(false);
  const fadeShellRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const viewSelectorRef = useRef<HTMLDivElement>(null);
  const requestedViewRef = useRef<ViewMode>('ANALYSIS');
  const viewTransitionActiveRef = useRef(false);

  const waitForCascadeFadeOut = useCallback(
    () => waitForOpacity(fadeShellRef.current, 0),
    [],
  );

  const runViewTransition = useCallback(async () => {
    if (viewTransitionActiveRef.current) return;
    viewTransitionActiveRef.current = true;
    // Commit the fade immediately instead of letting React batch it behind
    // any destination-data work started by the same click.
    flushSync(() => setIsViewTransitioning(true));
    await waitForOpacity(mainRef.current, 0);

    while (true) {
      const target = requestedViewRef.current;
      flushSync(() => setViewModeRaw(target));
      // One animation frame is enough for the hidden destination to commit
      // layout before the opacity transition starts. The old two-frame wait
      // added latency without changing the painted result.
      await nextFrame();
      if (requestedViewRef.current === target) break;
    }

    setIsViewTransitioning(false);
    viewTransitionActiveRef.current = false;
  }, []);

  // Fade the existing view fully out, swap the hidden layout, wait for a
  // stable paint, then fade the destination in.
  const setViewMode = useCallback((mode: ViewMode) => {
    requestedViewRef.current = mode;
    viewSelectorRef.current?.querySelectorAll<HTMLButtonElement>('[data-view-option]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.viewOption === mode));
    });
    if (mode === 'TIMELINE') setShouldFetchFullTimeline(true);
    if (mode === viewMode && !viewTransitionActiveRef.current) return;

    // Let the tiny selector update reach a paint before asking React to render
    // the heavier view transition. This keeps click feedback immediate without
    // shortening the 150 ms content fade that gives the dashboard its polish.
    if (!viewTransitionActiveRef.current) {
      requestAnimationFrame(() => requestAnimationFrame(() => void runViewTransition()));
    }
  }, [viewMode, runViewTransition]);

  // On mount, read URL hash and update viewMode (client-only, avoids hydration mismatch)
  useEffect(() => {
    const hash = window.location.hash.toLowerCase().replace('#', '');
    if (hash === 'timeline' || hash === 'TIMELINE') {
      setShouldFetchFullTimeline(true);
      requestedViewRef.current = 'TIMELINE';
      setViewModeRaw('TIMELINE');
    } else if (hash === 'guide') {
      requestedViewRef.current = 'GUIDE';
      setViewModeRaw('GUIDE');
    }

    viewSelectorRef.current?.querySelectorAll<HTMLButtonElement>('[data-view-option]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.viewOption === requestedViewRef.current));
    });
    hasInitializedFromHash.current = true;
  }, []);

  // Sync viewMode changes back to URL hash (skip first run to avoid clearing hash before reading)
  useEffect(() => {
    if (!hasInitializedFromHash.current) return; // Skip initial mount
    const hashMap: Record<string, string> = { 'ANALYSIS': '', 'TIMELINE': '#timeline', 'GUIDE': '#guide' };
    const newHash = hashMap[viewMode] || '';
    if (window.location.hash !== newHash) {
      window.history.replaceState(null, '', newHash || window.location.pathname);
    }
  }, [viewMode]);



  const [selectedEvent, setSelectedEvent] = useState<TimelineEvent | null>(null);
  const [showAllSources, setShowAllSources] = useState(false);
  const [isModalClosing, setIsModalClosing] = useState(false);

  // Simple close function for modal
  const closeModal = () => {
    setIsModalClosing(true);
    setTimeout(() => {
      setSelectedEvent(null);
      setIsModalClosing(false);
    }, 300); // Give animation time to complete (200ms transition + buffer)
  };

  // =============================================================================
  // STATIC REPOSITORY DATA
  // Dashboard data is baked into the deployment. The full timeline is fetched
  // lazily from the same deployment only when the Timeline view is opened.
  // =============================================================================

  const [clientTimelineEvents, setClientTimelineEvents] = useState<TimelineEvent[] | undefined>(undefined);

  const researchState = initialData.researchState;
  const activeSnapshot = initialData;
  const timelineVersion = String(
    initialData.deploymentVersion
      ?? researchState?.lastResearchAt
      ?? initialData.snapshotAt,
  );

  // The deployment is immutable after load. Re-check the tiny status artifact
  // when the user returns, and temporarily during the expected publication
  // window so an already-open page can move from RUNNING to fresh data.
  useEffect(() => {
    const loadedResearchAt = researchState?.lastResearchAt ?? 0;
    const loadedDeploymentVersion = initialData.deploymentVersion;
    if (!loadedResearchAt || researchState?.paused) return;

    let cancelled = false;
    let controller: AbortController | null = null;
    let lastCheckedAt = 0;
    let targetTimer: number | null = null;
    let graceTimer: number | null = null;
    let checkInterval: number | null = null;

    const checkForNewSnapshot = async () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastCheckedAt < 15_000) return;
      lastCheckedAt = now;
      controller?.abort();
      controller = new AbortController();

      try {
        const response = await fetch(`/data/status.json?research=${now}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) return;

        const snapshot = await response.json() as Pick<BorderClashData, 'researchState' | 'deploymentVersion'>;
        const publishedResearchAt = snapshot.researchState?.lastResearchAt ?? 0;
        const deploymentChanged = Boolean(
          snapshot.deploymentVersion
          && snapshot.deploymentVersion !== loadedDeploymentVersion,
        );
        if (!cancelled && (publishedResearchAt > loadedResearchAt || deploymentChanged)) {
          window.location.reload();
        }
      } catch (error) {
        if (!cancelled && error instanceof Error && error.name !== 'AbortError') {
          console.error('[BorderClash] Failed to check for a newer research snapshot:', error);
        }
      }
    };

    const startInterval = (milliseconds: number) => {
      if (checkInterval !== null) window.clearInterval(checkInterval);
      void checkForNewSnapshot();
      checkInterval = window.setInterval(checkForNewSnapshot, milliseconds);
    };

    const startTargetWindowChecks = () => {
      const intervalMs = researchState?.intervalHours && researchState.intervalHours > 0
        ? researchState.intervalHours * 60 * 60 * 1000
        : 12 * 60 * 60 * 1000;
      const targetAt = researchState?.nextRunAt ?? ((researchState?.lastResearchAt ?? 0) + intervalMs);
      if (!targetAt) return;

      const now = Date.now();
      const graceEndsAt = targetAt + RESEARCH_RUNNING_GRACE_SECONDS * 1000;
      const enterRunningWindow = () => {
        startInterval(RESEARCH_RUNNING_CHECK_MS);
        const remainingGrace = graceEndsAt - Date.now();
        if (remainingGrace > 0) {
          graceTimer = window.setTimeout(() => startInterval(RESEARCH_OVERDUE_CHECK_MS), remainingGrace);
        } else {
          startInterval(RESEARCH_OVERDUE_CHECK_MS);
        }
      };

      if (now >= targetAt) enterRunningWindow();
      else targetTimer = window.setTimeout(enterRunningWindow, targetAt - now);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') void checkForNewSnapshot();
    };
    const handleFocus = () => void checkForNewSnapshot();

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    startTargetWindowChecks();
    return () => {
      cancelled = true;
      controller?.abort();
      if (targetTimer !== null) window.clearTimeout(targetTimer);
      if (graceTimer !== null) window.clearTimeout(graceTimer);
      if (checkInterval !== null) window.clearInterval(checkInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, [
    initialData.deploymentVersion,
    researchState?.intervalHours,
    researchState?.lastResearchAt,
    researchState?.nextRunAt,
    researchState?.paused,
  ]);

  // Article age labels only have minute-level precision. Keep that clock out of
  // the one-second countdown path so the whole dashboard does not rerender each
  // second.
  useEffect(() => {
    const updateClock = () => setClockNow(Date.now());
    updateClock();
    const timer = window.setInterval(updateClock, 60_000);
    document.addEventListener('visibilitychange', updateClock);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', updateClock);
    };
  }, []);

  const warmTimeline = useCallback(() => {
    void loadTimeline(timelineVersion)
      .then((events) => {
        // The request is already intentionally warmed after page load on good
        // connections. Keep the parsed result in React too, so the user's first
        // Timeline click does not need a second state handoff after parsing.
        setClientTimelineEvents((current) => current ?? events);
      })
      .catch((error) => {
        if (error instanceof Error) {
          console.error('[BorderClash] Failed to warm timeline:', error);
        }
      });
  }, [timelineVersion]);

  // Warm the large optional asset only after the browser has spare time. A
  // versioned shared promise means hover, deep-link, idle warmup and click all
  // converge on one request/parse.
  useEffect(() => {
    const connection = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    if (connection?.saveData || connection?.effectiveType === 'slow-2g' || connection?.effectiveType === '2g') return;

    const idleWindow = window as unknown as {
      requestIdleCallback?: Window['requestIdleCallback'];
      cancelIdleCallback?: Window['cancelIdleCallback'];
    };
    let idleId: number | null = null;
    let timer: ReturnType<typeof globalThis.setTimeout> | null = null;
    let cancelled = false;

    const scheduleWarm = () => {
      if (cancelled) return;
      if (idleWindow.requestIdleCallback && idleWindow.cancelIdleCallback) {
        idleId = idleWindow.requestIdleCallback(warmTimeline, { timeout: 2_000 });
      } else {
        timer = globalThis.setTimeout(warmTimeline, 1_000);
      }
    };

    if (document.readyState === 'complete') scheduleWarm();
    else window.addEventListener('load', scheduleWarm, { once: true });

    return () => {
      cancelled = true;
      window.removeEventListener('load', scheduleWarm);
      if (idleId !== null) idleWindow.cancelIdleCallback?.(idleId);
      if (timer !== null) globalThis.clearTimeout(timer);
    };
  }, [warmTimeline]);

  useEffect(() => {
    if (!shouldFetchFullTimeline || clientTimelineEvents !== undefined) return;

    let active = true;
    loadTimeline(timelineVersion)
      .then((events) => {
        if (active) setClientTimelineEvents(events);
      })
      .catch((error) => {
        if (active && error instanceof Error) {
          console.error('[BorderClash] Failed to load timeline:', error);
          setShouldFetchFullTimeline(false);
        }
      });

    return () => {
      active = false;
    };
  }, [shouldFetchFullTimeline, clientTimelineEvents, timelineVersion]);

  const thailandNews = activeSnapshot.thailandNews ?? [];
  const cambodiaNews = activeSnapshot.cambodiaNews ?? [];
  const thailandPerspective = activeSnapshot.thailandPerspective;
  const cambodiaPerspective = activeSnapshot.cambodiaPerspective;
  const currentSummary = activeSnapshot.summary;
  const impact = activeSnapshot.impact;
  const articleCounts = activeSnapshot.articleCounts;
  const dashboardRiskLevel = (impact?.riskLevel || 'LOW').toUpperCase();

  // Keep the large Timeline request/JSON parse warm in the background, but do
  // not make Overview/Guide pay the virtual-list render cost. In particular,
  // language switches should not remeasure hundreds of hidden Timeline rows.
  const timelineEvents = viewMode === 'TIMELINE'
    ? (clientTimelineEvents ?? EMPTY_TIMELINE_EVENTS)
    : EMPTY_TIMELINE_EVENTS;

  const timelineLoading = viewMode === 'TIMELINE' && clientTimelineEvents === undefined;

  // --- CASCADE LAYOUT CONTROL ---
  // All layout logic (mobile detecting, width, ratios) is handled inside the hook
  const {
    containerRef,
    sidebarRef,
    neutralCardRef,
    perspectivesRef,
    isDesktop,
    containerWidth,
    neutralRatio,
    forceMobile,
    lang,
    isLayoutReady,
    isMeasuring,
    setLang
  } = useCascadeLayout({
    awaitBeforeMeasure: waitForCascadeFadeOut
  });

  const activeLanguage = requestedLang ?? lang;

  useEffect(() => {
    if (!requestedLang || requestedLang === lang || !isLayoutReady) return;

    // Guarantee that the tiny selector feedback gets a paint before the full
    // dashboard begins fading out for the language/layout transaction.
    let secondFrame = 0;
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => setLang(requestedLang));
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      if (secondFrame) cancelAnimationFrame(secondFrame);
    };
  }, [requestedLang, lang, isLayoutReady, setLang]);

  // Get translations for current lang
  const t = TRANSLATIONS[lang as Lang];

  // Only modals lock page scrolling. Layout measurement must never trap the page.
  useLayoutEffect(() => {
    const shouldLockPageScroll = Boolean(selectedEvent);
    const root = document.documentElement;

    root.style.overflowY = shouldLockPageScroll ? 'hidden' : '';

    return () => {
      root.style.overflowY = '';
    };
  }, [selectedEvent]);

  const getPerspectiveSummary = (perspective: Perspective | null) => {
    if (!perspective) return null;
    return localizedText(lang as Lang, perspective.summary, perspective.summaryTh, perspective.summaryKh);
  };

  const getSummary = (summary: CurrentSummary | null) => {
    if (!summary) return null;
    return localizedText(lang as Lang, summary.summary, summary.summaryTh, summary.summaryKh);
  };

  const getKeyUpdates = (summary: CurrentSummary | null) => {
    if (!summary) return [];
    return localizedArray(lang as Lang, summary.keyUpdates || [], summary.keyUpdatesTh, summary.keyUpdatesKh);
  };

  // --- Modal Navigation & Touch State ---

  // Compute sorted events for navigation (memoized)
  // Sort by date first, then by timeOfDay, then by importance (matching timeline display order)
  const sortedEvents = useMemo(() => {
    if (!timelineEvents) return [];
    return [...timelineEvents].sort((a, b) => {
      // First sort by date
      const dateCompare = new Date(a.date).getTime() - new Date(b.date).getTime();
      if (dateCompare !== 0) return dateCompare;

      // Then by time of day (ascending - earliest first)
      const timeA = a.timeOfDay || '23:59';
      const timeB = b.timeOfDay || '23:59';
      if (timeA !== timeB) return timeA.localeCompare(timeB);

      // Finally by importance (descending - most important first)
      return (b.importance || 0) - (a.importance || 0);
    });
  }, [timelineEvents]);

  const currentIndex = selectedEvent ? sortedEvents.findIndex((e) => e._id === selectedEvent._id) : -1;
  const hasNext = currentIndex !== -1 && currentIndex < sortedEvents.length - 1;
  const hasPrev = currentIndex > 0;

  // Navigation fade state
  const [isNavigating, setIsNavigating] = useState(false);
  const [previousEvent, setPreviousEvent] = useState<TimelineEvent | null>(null);

  // Crossfade navigation - overlap old and new
  const goToNext = () => {
    if (hasNext && !isNavigating) {
      setPreviousEvent(selectedEvent);
      setSelectedEvent(sortedEvents[currentIndex + 1]);
      setShowAllSources(false);
      setIsNavigating(true);

      setTimeout(() => {
        setIsNavigating(false);
        setPreviousEvent(null);
      }, 300);
    }
  };

  const goToPrev = () => {
    if (hasPrev && !isNavigating) {
      setPreviousEvent(selectedEvent);
      setSelectedEvent(sortedEvents[currentIndex - 1]);
      setShowAllSources(false);
      setIsNavigating(true);

      setTimeout(() => {
        setIsNavigating(false);
        setPreviousEvent(null);
      }, 300);
    }
  };

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') closeModal();
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') goToNext();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') goToPrev();
  };

  const isSyncing = researchState?.status === 'syncing';

  // --- TIMELINE STATE AND LOGIC ---
  const selectedTimelineDateRef = useRef<string | null>(null);
  const [isScrollJump, setIsScrollJump] = useState(false);
  const [timelinePreloadTargetIndex, setTimelinePreloadTargetIndex] = useState<number | null>(null);
  const [showMinorEvents, setShowMinorEventsRaw] = useState(false); // Toggle for showing events with importance < 70
  const [isFilterTransitioning, setIsFilterTransitioning] = useState(false); // For fade animation

  // Ref to remember date during filter toggle (for scroll restoration)
  const filterToggleDateRef = useRef<string | null>(null);
  const languageSwitchDateRef = useRef<string | null>(null);
  const requestedMinorEventsRef = useRef(showMinorEvents);
  const filterTransitionActiveRef = useRef(false);
  const timelineContentRef = useRef<HTMLDivElement>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const timelineVirtualRowsRef = useRef<HTMLDivElement>(null);
  const datePickerRef = useRef<HTMLDivElement>(null);
  const datePickerFollowFrameRef = useRef<number | null>(null);
  const datePickerFollowTargetRef = useRef<number | null>(null);
  const datePickerCenterCacheRef = useRef<Map<string, number>>(new Map());
  const scrollToDateRef = useRef<(date: string, behavior?: 'auto' | 'smooth', preloadAttempted?: boolean) => void>(() => {});
  const timelineGlideRef = useRef<{
    animation: Animation;
    startOffset: number;
  } | null>(null);

  const cancelTimelineGlide = useCallback((commitVisualPosition: boolean) => {
    const activeGlide = timelineGlideRef.current;
    if (!activeGlide) return;

    const container = timelineScrollRef.current;
    const rows = timelineVirtualRowsRef.current;
    let visualOffset = 0;

    if (commitVisualPosition && rows) {
      const transform = getComputedStyle(rows).transform;
      if (transform && transform !== 'none') {
        visualOffset = new DOMMatrixReadOnly(transform).m42;
      }
    }

    activeGlide.animation.onfinish = null;
    activeGlide.animation.cancel();
    timelineGlideRef.current = null;

    if (commitVisualPosition && container && visualOffset !== 0) {
      const maxScrollOffset = Math.max(0, container.scrollHeight - container.clientHeight);
      container.scrollTop = Math.max(
        0,
        Math.min(maxScrollOffset, activeGlide.startOffset - visualOffset),
      );
    }
  }, []);

  const cancelDatePickerFollow = useCallback(() => {
    if (datePickerFollowFrameRef.current !== null) {
      cancelAnimationFrame(datePickerFollowFrameRef.current);
      datePickerFollowFrameRef.current = null;
    }
    datePickerFollowTargetRef.current = null;
  }, []);

  const setTimelineDateSelection = useCallback((date: string) => {
    selectedTimelineDateRef.current = date;

    const picker = datePickerRef.current;
    if (!picker) return;

    const button = picker.querySelector<HTMLElement>(`[data-date="${date}"]`);
    if (!button) return;

    const previous = picker.querySelector<HTMLElement>('[data-selected="true"]');
    if (previous !== button) {
      previous?.removeAttribute('data-selected');
      previous?.removeAttribute('aria-current');
      button.dataset.selected = 'true';
      button.setAttribute('aria-current', 'date');
    }
  }, []);

  const getDatePickerCenter = useCallback((date: string) => {
    const cached = datePickerCenterCacheRef.current.get(date);
    if (cached !== undefined) return cached;

    const picker = datePickerRef.current;
    const button = picker?.querySelector<HTMLElement>(`[data-date="${date}"]`);
    if (!picker || !button) return null;

    const center = button.offsetLeft + (button.offsetWidth / 2);
    datePickerCenterCacheRef.current.set(date, center);
    return center;
  }, []);

  const scrollDatePickerToCenter = useCallback((center: number, behavior: 'auto' | 'smooth') => {
    const picker = datePickerRef.current;
    if (!picker) return;

    const maxScrollLeft = Math.max(0, picker.scrollWidth - picker.clientWidth);
    const targetScrollLeft = Math.max(
      0,
      Math.min(maxScrollLeft, center - (picker.clientWidth / 2)),
    );

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (behavior === 'auto' || reducedMotion) {
      cancelDatePickerFollow();
      picker.scrollLeft = targetScrollLeft;
      return;
    }

    datePickerFollowTargetRef.current = targetScrollLeft;
    if (datePickerFollowFrameRef.current !== null) return;

    let previousFrameTime = performance.now();
    const follow = (frameTime: number) => {
      const livePicker = datePickerRef.current;
      const target = datePickerFollowTargetRef.current;
      if (!livePicker || target === null) {
        datePickerFollowFrameRef.current = null;
        return;
      }

      const delta = target - livePicker.scrollLeft;
      if (Math.abs(delta) < 0.75) {
        livePicker.scrollLeft = target;
        datePickerFollowFrameRef.current = null;
        datePickerFollowTargetRef.current = null;
        return;
      }

      const elapsed = Math.min(64, Math.max(0, frameTime - previousFrameTime));
      previousFrameTime = frameTime;
      const blend = 1 - Math.exp(-elapsed / 55);
      livePicker.scrollLeft += delta * blend;
      datePickerFollowFrameRef.current = requestAnimationFrame(follow);
    };

    datePickerFollowFrameRef.current = requestAnimationFrame(follow);
  }, [cancelDatePickerFollow]);

  const syncTimelineDateSelection = useCallback((date: string, behavior: 'auto' | 'smooth' = 'smooth') => {
    setTimelineDateSelection(date);
    const center = getDatePickerCenter(date);
    if (center !== null) scrollDatePickerToCenter(center, behavior);
  }, [getDatePickerCenter, scrollDatePickerToCenter, setTimelineDateSelection]);

  const syncTimelineScrollPosition = useCallback((date: string, nextDate: string | null, progress: number) => {
    cancelDatePickerFollow();
    if (selectedTimelineDateRef.current !== date) setTimelineDateSelection(date);

    const picker = datePickerRef.current;
    const currentCenter = getDatePickerCenter(date);
    if (!picker || currentCenter === null) return;

    const nextCenter = nextDate ? getDatePickerCenter(nextDate) : null;
    const clampedProgress = Math.max(0, Math.min(1, progress));
    const interpolatedCenter = nextCenter === null
      ? currentCenter
      : currentCenter + ((nextCenter - currentCenter) * clampedProgress);

    const maxScrollLeft = Math.max(0, picker.scrollWidth - picker.clientWidth);
    picker.scrollLeft = Math.max(
      0,
      Math.min(maxScrollLeft, interpolatedCenter - (picker.clientWidth / 2)),
    );
  }, [cancelDatePickerFollow, getDatePickerCenter, setTimelineDateSelection]);

  useEffect(() => () => cancelDatePickerFollow(), [cancelDatePickerFollow]);

  const handleLanguageChange = useCallback((nextLang: Lang) => {
    if (nextLang === activeLanguage) return;

    if (viewMode === 'TIMELINE') {
      cancelTimelineGlide(true);
      languageSwitchDateRef.current ??= selectedTimelineDateRef.current;
    } else {
      languageSwitchDateRef.current = null;
    }

    setRequestedLang(nextLang);
  }, [activeLanguage, cancelTimelineGlide, viewMode]);

  // Fade fully out, change the event set, restore the equivalent date while
  // hidden, then reveal the settled timeline.
  const setShowMinorEvents = useCallback((value: boolean) => {
    cancelTimelineGlide(true);
    requestedMinorEventsRef.current = value;
    if (value === showMinorEvents && !filterTransitionActiveRef.current) return;
    filterToggleDateRef.current = selectedTimelineDateRef.current;
    if (filterTransitionActiveRef.current) return;

    filterTransitionActiveRef.current = true;
    void (async () => {
      setIsFilterTransitioning(true);
      await waitForOpacity(timelineContentRef.current, 0);

      let applied = showMinorEvents;
      while (true) {
        const target = requestedMinorEventsRef.current;
        if (target !== applied) {
          flushSync(() => setShowMinorEventsRaw(target));
          applied = target;
        }
        await waitForPaint();
        if (requestedMinorEventsRef.current === applied) break;
      }

      const rememberedDate = filterToggleDateRef.current;
      if (rememberedDate) {
        const availableDates = Array.from(new Set(
          timelineEvents
            .filter((event) => event.date && (applied || (event.importance || 0) >= TIMELINE_IMPORTANCE_THRESHOLD))
            .map((event) => event.date),
        )).sort();

        if (availableDates.length > 0) {
          const restoreDate = availableDates.includes(rememberedDate)
            ? rememberedDate
            : availableDates.reduce((nearest, date) => (
              Math.abs(new Date(date).getTime() - new Date(rememberedDate).getTime())
                < Math.abs(new Date(nearest).getTime() - new Date(rememberedDate).getTime())
                ? date
                : nearest
            ), availableDates[0]);
          scrollToDateRef.current(restoreDate, 'auto');
          await nextFrame();
        }
      }

      filterToggleDateRef.current = null;
      setIsFilterTransitioning(false);
      filterTransitionActiveRef.current = false;
    })();
  }, [cancelTimelineGlide, showMinorEvents, timelineEvents]);

  // Anti-Snapback Refs: Lock updates during programmatic scrolling
  const isProgrammaticScroll = useRef(false);
  const scrollTimeout = useRef<NodeJS.Timeout | null>(null);
  const scrollJumpToken = useRef(0);

  // Derive available dates and group events by date (filtered by importance)
  const { timelineDates, groupedEvents, dateCounts, totalEventsCount, filteredEventsCount } = useMemo(() => {
    if (!timelineEvents || timelineEvents.length === 0) {
      return { timelineDates: [], groupedEvents: {} as Record<string, TimelineEvent[]>, dateCounts: {}, totalEventsCount: 0, filteredEventsCount: 0 };
    }

    // counts per date and group events (filtered by importance unless showMinorEvents is true)
    const counts: Record<string, number> = {};
    const groups: Record<string, TimelineEvent[]> = {};
    let total = 0;
    let filtered = 0;

    timelineEvents.forEach((e) => {
      if (e.date) {
        total++;
        // Filter by importance threshold unless showMinorEvents is enabled
        const importance = e.importance || 0;
        if (showMinorEvents || importance >= TIMELINE_IMPORTANCE_THRESHOLD) {
          filtered++;
          counts[e.date] = (counts[e.date] || 0) + 1;
          if (!groups[e.date]) groups[e.date] = [];
          groups[e.date].push(e);
        }
      }
    });

    // Sort events within each group by time ascending (morning first)
    Object.keys(groups).forEach(date => {
      groups[date].sort((a, b) => {
        const timeA = a.timeOfDay || '23:59';
        const timeB = b.timeOfDay || '23:59';
        if (timeA !== timeB) return timeA.localeCompare(timeB);
        return (b.importance || 0) - (a.importance || 0);
      });
    });

    // Unique dates sorted ascending (oldest first) - only dates with events
    const dates = Object.keys(counts).sort();

    return { timelineDates: dates, groupedEvents: groups, dateCounts: counts, totalEventsCount: total, filteredEventsCount: filtered };
  }, [timelineEvents, showMinorEvents]);

  useLayoutEffect(() => {
    datePickerCenterCacheRef.current.clear();
  }, [lang, timelineDates, containerWidth, forceMobile]);

  // Seed the semantic selection once. Scroll-driven changes stay in the ref so
  // crossing a date never re-renders the full dashboard tree.
  useEffect(() => {
    if (!selectedTimelineDateRef.current && timelineDates.length > 0) {
      selectedTimelineDateRef.current = timelineDates[timelineDates.length - 1];
    }
  }, [timelineDates]);

  // Handle auto-scroll to latest date on initial load or view switch (ONLY ONCE)
  useEffect(() => {
    if (viewMode === 'TIMELINE' && timelineDates.length > 0 && !hasAutoScrolledTimeline.current) {
      const latestDate = timelineDates[timelineDates.length - 1];
      let cancelled = false;
      void waitForPaint().then(() => {
        if (cancelled) return;
        scrollToDateRef.current(latestDate, 'auto');
        hasAutoScrolledTimeline.current = true;
      });
      return () => {
        cancelled = true;
      };
    }
  }, [viewMode, timelineDates]);

  // Re-apply the current selection when the picker mounts or its date set
  // changes. Frequent scroll-follow updates are handled imperatively below.
  useEffect(() => {
    if (viewMode !== 'TIMELINE' || timelineDates.length === 0) return;

    let cancelled = false;
    void waitForPaint().then(() => {
      if (cancelled) return;
      const date = selectedTimelineDateRef.current ?? timelineDates[timelineDates.length - 1];
      if (date) syncTimelineDateSelection(date, 'auto');
    });

    return () => {
      cancelled = true;
    };
  }, [syncTimelineDateSelection, timelineDates, viewMode]);

  // NOTE: Lenis removed from timeline - it conflicts with virtualization.
  // Native scrolling + virtualization = optimal performance.

  // Initialize custom horizontal scroll wheel & mouse drag-to-scroll handlers
  useEffect(() => {
    const container = datePickerRef.current;
    if (!container || viewMode !== 'TIMELINE') return;

    let isDown = false;
    let startX = 0;
    let scrollLeftVal = 0;
    let dragDistance = 0;

    const handleWheelEvent = (e: WheelEvent) => {
      // Map vertical scroll (deltaY) to horizontal scroll (scrollLeft)
      if (e.deltaY !== 0) {
        e.preventDefault();
        cancelDatePickerFollow();
        container.scrollBy({
          left: e.deltaY,
          behavior: 'auto'
        });
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      // Only drag with left click
      if (e.button !== 0) return;
      cancelDatePickerFollow();
      isDown = true;
      startX = e.clientX;
      scrollLeftVal = container.scrollLeft;
      dragDistance = 0;
      
      container.style.cursor = 'grabbing';
      document.body.style.cursor = 'grabbing';
      document.body.style.userSelect = 'none';

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!isDown) return;
      const dx = e.clientX - startX;
      container.scrollLeft = scrollLeftVal - dx;
      dragDistance = Math.abs(dx);
    };

    const handleMouseUp = () => {
      isDown = false;
      container.style.cursor = '';
      document.body.style.cursor = '';
      document.body.style.removeProperty('user-select');
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    const handleTouchStart = () => {
      cancelDatePickerFollow();
    };

    const handleClickCapture = (e: MouseEvent) => {
      // Intercept and prevent the click event from selecting the date button if the mouse was dragged
      if (dragDistance > 5) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    container.addEventListener('wheel', handleWheelEvent, { passive: false });
    container.addEventListener('mousedown', handleMouseDown);
    container.addEventListener('touchstart', handleTouchStart, { passive: true });
    container.addEventListener('click', handleClickCapture, true); // Use capture phase to intercept button click events

    return () => {
      container.removeEventListener('wheel', handleWheelEvent);
      container.removeEventListener('mousedown', handleMouseDown);
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('click', handleClickCapture, true);
      // Clean up window listeners in case we unmount mid-drag
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.removeProperty('user-select');
    };
  }, [cancelDatePickerFollow, viewMode]);

  // Helper to format dates correctly for all languages (fixing Chrome/Khmer issues)
  const formatDate = (dateInput: string | number | Date, formatStr: 'short' | 'long' | 'weekday' | 'weekday-short' = 'long') => {
    const d = new Date(dateInput);

    if (lang === 'kh') {
      const day = d.getDate();
      const month = KH_MONTHS[d.getMonth()];
      const year = d.getFullYear();

      if (formatStr === 'short') return `${day} ${month}`;
      if (formatStr === 'weekday' || formatStr === 'weekday-short') return `${day} ${month}`; // Simplified for header if needed
      return `${day} ${month} ${year}`; // Default long
    }

    if (lang === 'th' && (formatStr === 'short' || formatStr === 'weekday-short')) {
      const day = d.getDate();
      const month = TH_MONTHS_SHORT[d.getMonth()];
      if (formatStr === 'weekday-short') {
        const weekday = d.toLocaleDateString('th-TH', { weekday: 'short', numberingSystem: 'latn' });
        return `${weekday} ${day} ${month}`;
      }
      return `${day} ${month}`;
    }

    // Existing logic for others
    const locale = lang === 'th' ? 'th-TH' : 'en-US';

    if (formatStr === 'short') {
      return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', numberingSystem: 'latn' });
    }
    if (formatStr === 'weekday') {
      return d.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', numberingSystem: 'latn' });
    }
    if (formatStr === 'weekday-short') {
      return d.toLocaleDateString(locale, { weekday: 'long', month: 'short', day: 'numeric', numberingSystem: 'latn' });
    }
    return d.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric', numberingSystem: 'latn' });
  };

  // Build flat list for virtualization: [header, event, event, ..., header, event, ...]
  // Each item has { type: 'header' | 'event', date: string, event?: any, eventIndex?: number }
  const virtualItems = useMemo(() => {
    const items: TimelineVirtualItem[] = [];
    let globalEventIndex = 0; // Running counter across all dates

    timelineDates.forEach(date => {
      const events = groupedEvents[date] || [];
      items.push({ type: 'header', date, eventsInDate: events.length });
      events.forEach((event) => {
        items.push({ type: 'event', date, event, eventIndex: globalEventIndex });
        globalEventIndex++;
      });
    });
    return items;
  }, [timelineDates, groupedEvents]);

  // Date-to-index mapping for scrollToDate
  const dateToVirtualIndex = useMemo(() => {
    const map: Record<string, number> = {};
    virtualItems.forEach((item, idx) => {
      if (item.type === 'header' && map[item.date] === undefined) {
        map[item.date] = idx;
      }
    });
    return map;
  }, [virtualItems]);

  const dateToTimelineIndex = useMemo(() => {
    const map: Record<string, number> = {};
    timelineDates.forEach((date, index) => {
      map[date] = index;
    });
    return map;
  }, [timelineDates]);

  // Virtualizer setup
  const rowVirtualizer = useVirtualizer({
    count: virtualItems.length,
    getScrollElement: () => timelineScrollRef.current,
    directDomUpdates: true,
    estimateSize: (index) => {
      const item = virtualItems[index];
      if (item?.type === 'header') return 60;
      if (lang === 'kh') return 220;
      if (lang === 'th') return 195;
      return 180;
    },
    // Keep steady-state overscan modest. A qualifying unmounted date can
    // temporarily extend this range so glide/teleport does not depend on
    // which direction happened to be mounted already.
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      if (timelinePreloadTargetIndex === null || indexes.includes(timelinePreloadTargetIndex)) return indexes;

      const start = Math.min(indexes[0] ?? range.startIndex, timelinePreloadTargetIndex);
      const end = Math.max(indexes[indexes.length - 1] ?? range.endIndex, timelinePreloadTargetIndex);
      return Array.from({ length: end - start + 1 }, (_, offset) => start + offset);
    },
    overscan: 15, // Preload nearby rows so compositor glides never reveal gaps
  });

  // A programmatic date move owns scrollTop until it lands. Suppress
  // measurement anchoring during that move, then preserve TanStack's default
  // anchoring semantics afterwards. Returning true for every resize outside
  // a glide over-corrects dense timelines when a below-fold row is first
  // measured, producing a visible post-animation snap.
  rowVirtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
    if (isProgrammaticScroll.current) return false;

    const scrollOffset = instance.scrollOffset ?? 0;
    const isFirstMeasure = !instance.itemSizeCache.has(item.key);
    return isFirstMeasure
      ? item.start < scrollOffset
      : item.end <= scrollOffset && instance.scrollDirection !== 'backward';
  };

  // TanStack can measure only the rows we actually mount and reuse those
  // measurements. Clear cached row sizes when the typography/layout geometry
  // changes so offscreen estimates never become stale across languages,
  // event-filter modes, or desktop/mobile layout changes. Filter mode changes
  // which row occupies each virtual index, so its index-keyed size cache must
  // be rebuilt before a nearby glide can trust those offsets. isLayoutReady
  // also catches physical mobile width changes, where containerWidth
  // intentionally remains null.
  useLayoutEffect(() => {
    if (viewMode === 'TIMELINE' && isLayoutReady) {
      rowVirtualizer.measure();
      const container = timelineScrollRef.current;
      if (container) {
        const maxScroll = Math.max(0, rowVirtualizer.getTotalSize() - container.clientHeight);
        if (container.scrollTop > maxScroll) container.scrollTop = maxScroll;
        container.dispatchEvent(new Event('scroll'));
      }
    }
  }, [rowVirtualizer, viewMode, lang, showMinorEvents, containerWidth, forceMobile, isLayoutReady]);

  // Nearby dates glide; physically distant dates fade/teleport. Use both date
  // distance and actual travel distance so a date with many events cannot turn
  // an adjacent click into a long or inconsistent animation.
  const scrollToDate = useCallback((date: string, behavior: 'auto' | 'smooth' = 'smooth', preloadAttempted = false) => {
    const container = timelineScrollRef.current;
    const index = dateToVirtualIndex[date];
    if (!container || index === undefined) return;

    const token = ++scrollJumpToken.current;
    cancelTimelineGlide(true);
    rowVirtualizer.cancelScroll();
    if (!preloadAttempted) setTimelinePreloadTargetIndex(null);
    // The latest request owns visibility too. A far request sets this back to
    // hidden below; a nearby request must not inherit an interrupted far fade.
    setIsScrollJump(false);

    const targetInfo = rowVirtualizer.getOffsetForIndex(index, 'start');
    if (!targetInfo) return;
    const targetElement = container.querySelector<HTMLElement>(`[data-index="${index}"]`);
    const renderedTargetOffset = targetElement
      ? container.scrollTop + targetElement.getBoundingClientRect().top - container.getBoundingClientRect().top
      : null;

    const currentDate = selectedTimelineDateRef.current;
    const currentDateIndex = currentDate ? timelineDates.indexOf(currentDate) : -1;
    const targetDateIndex = timelineDates.indexOf(date);
    const dateDistance = currentDateIndex >= 0 && targetDateIndex >= 0
      ? Math.abs(targetDateIndex - currentDateIndex)
      : Number.POSITIVE_INFINITY;
    const maxScrollOffset = Math.max(0, container.scrollHeight - container.clientHeight);
    const estimatedTargetOffset = Math.max(0, Math.min(maxScrollOffset, targetInfo[0]));
    const initialTargetOffset = Math.max(0, Math.min(maxScrollOffset, renderedTargetOffset ?? estimatedTargetOffset));
    const travelDistance = Math.abs(initialTargetOffset - container.scrollTop);
    const estimatedTravelDistance = Math.abs(estimatedTargetOffset - container.scrollTop);
    const maxSmoothDistance = container.clientHeight * 3.75;
    const targetIsRendered = renderedTargetOffset !== null;

    // LOCK: Prevent scroll listener from overwriting selection during animation
    isProgrammaticScroll.current = true;

    // Clear existing timeout
    if (scrollTimeout.current) clearTimeout(scrollTimeout.current);

    // Set safety unlock (fallback if scroll event logic fails)
    scrollTimeout.current = setTimeout(() => {
      cancelTimelineGlide(true);
      setTimelinePreloadTargetIndex(null);
      isProgrammaticScroll.current = false;
      setIsScrollJump(false); // Safety reset
    }, 1200);

    syncTimelineDateSelection(date, behavior);

    const finishProgrammaticScroll = () => {
      if (scrollJumpToken.current !== token) return;
      if (scrollTimeout.current) {
        clearTimeout(scrollTimeout.current);
        scrollTimeout.current = null;
      }
      setTimelinePreloadTargetIndex(null);
      isProgrammaticScroll.current = false;
    };

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (behavior === 'auto' || reducedMotion) {
      setTimelinePreloadTargetIndex(null);
      rowVirtualizer.scrollToIndex(index, { align: 'start', behavior: 'auto' });
      container.dispatchEvent(new Event('scroll'));
      setIsScrollJump(false);
      requestAnimationFrame(() => requestAnimationFrame(finishProgrammaticScroll));
      return;
    }

    const shouldPrepareGlide = !preloadAttempted
      && dateDistance <= 4
      && estimatedTravelDistance <= maxSmoothDistance
      && !targetIsRendered
      && timelineVirtualRowsRef.current !== null;

    if (shouldPrepareGlide) {
      setTimelinePreloadTargetIndex(index);
      void (async () => {
        await waitForPaint();
        if (scrollJumpToken.current !== token) return;
        scrollToDateRef.current(date, behavior, true);
      })();
      return;
    }

    const shouldGlide = dateDistance <= 4
      && travelDistance <= maxSmoothDistance
      && targetIsRendered
      && timelineVirtualRowsRef.current !== null;

    if (shouldGlide) {
      const distanceRatio = Math.min(1, travelDistance / maxSmoothDistance);
      const startOffset = container.scrollTop;
      const distance = initialTargetOffset - startOffset;
      const durationMs = 210 + (distanceRatio * 90);
      const rows = timelineVirtualRowsRef.current!;
      const animation = rows.animate(
        [
          { transform: 'translate3d(0, 0, 0)' },
          { transform: `translate3d(0, ${-distance}px, 0)` },
        ],
        {
          duration: durationMs,
          easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
          fill: 'forwards',
        },
      );
      timelineGlideRef.current = { animation, startOffset };

      animation.onfinish = () => {
        if (scrollJumpToken.current !== token || timelineGlideRef.current?.animation !== animation) return;
        const liveContainer = timelineScrollRef.current;
        if (!liveContainer) {
          timelineGlideRef.current = null;
          finishProgrammaticScroll();
          return;
        }

        liveContainer.scrollTop = initialTargetOffset;
        animation.cancel();
        timelineGlideRef.current = null;
        // The compositor owns motion only until the real scroll position is
        // committed. Unlock immediately afterwards so late row measurements
        // can use TanStack's normal scroll compensation and keep the landed
        // content visually pinned.
        finishProgrammaticScroll();
      };
      return;
    }

    setTimelinePreloadTargetIndex(null);
    setIsScrollJump(true);
    void (async () => {
      await waitForOpacity(timelineScrollRef.current, 0);
      if (scrollJumpToken.current !== token) return;
      rowVirtualizer.scrollToIndex(index, { align: 'start', behavior: 'auto' });
      await waitForPaint();
      if (scrollJumpToken.current !== token) return;
      setIsScrollJump(false);
      finishProgrammaticScroll();
    })();
  }, [cancelTimelineGlide, dateToVirtualIndex, rowVirtualizer, syncTimelineDateSelection, timelineDates]);

  // Typography changes can move every virtual row. Preserve the semantic date
  // anchor captured before the language transaction instead of the old pixel
  // offset, after the new-language measurements have been invalidated above.
  useLayoutEffect(() => {
    const targetDate = languageSwitchDateRef.current;
    if (!targetDate || viewMode !== 'TIMELINE' || !isLayoutReady) return;

    languageSwitchDateRef.current = null;
    scrollToDate(targetDate, 'auto');
  }, [lang, isLayoutReady, scrollToDate, viewMode]);

  // Keep scrollToDateRef updated with latest function
  useEffect(() => {
    scrollToDateRef.current = scrollToDate;
  }, [scrollToDate]);

  // Sync date selector when user scrolls (optimized with refs to avoid re-binding)
  const virtualizerRef = useRef(rowVirtualizer);
  const virtualItemsRef = useRef(virtualItems);

  useEffect(() => {
    virtualizerRef.current = rowVirtualizer;
    virtualItemsRef.current = virtualItems;
  });

  useEffect(() => {
    if (!timelineScrollRef.current || timelineDates.length === 0) return;

    let scrollFrame: number | null = null;

    const handleScroll = () => {
      const container = timelineScrollRef.current;
      if (!container) return;

      // Programmatic moves own both the viewport and selected date until they
      // land. Intermediate virtualizer measurements must not fight that move.
      if (isProgrammaticScroll.current || filterToggleDateRef.current) return;

      // 1. Check if we are at the very bottom (to fix the "Dec 28 vs 29" issue)

      const isAtBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 50;
      if (isAtBottom && timelineDates.length > 0) {
        const latestDate = timelineDates[timelineDates.length - 1];
        syncTimelineScrollPosition(latestDate, null, 1);
        return;
      }

      if (scrollFrame !== null) return;
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = null;
        // Calculate threshold line (20% from top of view)
        const threshold = container.scrollTop + (container.clientHeight * 0.2);

        // Get currently rendered virtual items
        const currentVirtualItems = virtualizerRef.current.getVirtualItems();

        // Find the item that overlaps the threshold line
        const match = currentVirtualItems.find(item => item.end >= threshold);

        if (match) {
          const allItems = virtualItemsRef.current;
          if (allItems && allItems[match.index]) {
            const date = allItems[match.index].date;
            const dateIndex = dateToTimelineIndex[date] ?? -1;
            if (date && dateIndex >= 0) {
              const nextDate = timelineDates[dateIndex + 1] ?? null;
              let progress = 0;

              if (nextDate) {
                const currentVirtualIndex = dateToVirtualIndex[date];
                const nextVirtualIndex = dateToVirtualIndex[nextDate];
                const currentOffset = currentVirtualIndex === undefined
                  ? null
                  : virtualizerRef.current.getOffsetForIndex(currentVirtualIndex, 'start')?.[0] ?? null;
                const nextOffset = nextVirtualIndex === undefined
                  ? null
                  : virtualizerRef.current.getOffsetForIndex(nextVirtualIndex, 'start')?.[0] ?? null;

                if (currentOffset !== null && nextOffset !== null && nextOffset > currentOffset) {
                  progress = (threshold - currentOffset) / (nextOffset - currentOffset);
                }
              }

              syncTimelineScrollPosition(date, nextDate, progress);
            }
          }
        }
      });
    };

    const container = timelineScrollRef.current;

    // Unlock on manual interaction (user grabs scrollbar, touches screen, or uses wheel)
    const unlockScroll = () => {
      if (isProgrammaticScroll.current) {
        scrollJumpToken.current += 1;
        cancelTimelineGlide(true);
        setTimelinePreloadTargetIndex(null);
        virtualizerRef.current.cancelScroll();
        if (scrollTimeout.current) {
          clearTimeout(scrollTimeout.current);
          scrollTimeout.current = null;
        }
        isProgrammaticScroll.current = false;
        setIsScrollJump(false);
      }
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    container.addEventListener('wheel', unlockScroll, { passive: true });
    container.addEventListener('touchstart', unlockScroll, { passive: true });

    return () => {
      container.removeEventListener('scroll', handleScroll);
      container.removeEventListener('wheel', unlockScroll);
      container.removeEventListener('touchstart', unlockScroll);
      if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
    };
  }, [cancelTimelineGlide, dateToTimelineIndex, dateToVirtualIndex, syncTimelineScrollPosition, timelineDates]);

  // Category colors for event rendering
  const categoryColors: Record<string, string> = {
    military: 'bg-red-500',
    diplomatic: 'bg-blue-500',
    humanitarian: 'bg-yellow-500',
    political: 'bg-purple-500',
  };

  const categoryImportantCardBorders: Record<string, string> = {
    military: 'border-red-500/70',
    diplomatic: 'border-blue-500/70',
    humanitarian: 'border-yellow-500/70',
    political: 'border-purple-500/70',
  };

  const categoryImportantNodeRings: Record<string, string> = {
    military: 'ring-red-500/70',
    diplomatic: 'ring-blue-500/70',
    humanitarian: 'ring-yellow-500/70',
    political: 'ring-purple-500/70',
  };

  // Scope script-specific typography roles without scattering language
  // conditionals through the component markup.
  const langClass = lang === 'th' ? 'lang-th' : lang === 'kh' ? 'lang-kh' : '';

  return (
    <div
      ref={fadeShellRef}
      className={`min-h-screen grid grid-rows-[1fr_auto_1fr] transition-opacity duration-[150ms] ease-out ${langClass} ${forceMobile ? 'force-mobile' : ''}`}
      style={{ opacity: isLayoutReady ? 1 : 0 }}
    >
      {/* Top spacer - flexes equally with bottom */}
      <div />
      <div
        ref={containerRef}
        className="dashboard-layout relative p-4 xl:p-6 2xl:p-8 flex flex-col xl:flex-row gap-4 xl:gap-6 mx-auto w-full"
        style={{ maxWidth: containerWidth ? `${containerWidth}px` : undefined }}
      >
        {/* The Risograph Grain Overlay */}
        <div className="riso-grain"></div>

        {/* Left Sidebar / Header (Mobile Top) */}
        <aside ref={sidebarRef} className="dashboard-sidebar w-full xl:w-64 flex-shrink-0 flex flex-col gap-2 self-start">
          <div className="dashboard-sidebar-header border-4 border-riso-ink p-3 bg-riso-paper">
            <h1 className="dashboard-sidebar-title font-display text-5xl md:text-6xl leading-none tracking-tighter text-riso-ink mb-2">
              BORDER CLASH
            </h1>
            <div className="dashboard-sidebar-status flex items-center gap-2 mb-4">
              <div className={`dashboard-status-dot ${isSyncing
                ? 'bg-riso-accent text-riso-accent'
                : researchState?.status === 'error' || dashboardRiskLevel === 'CRITICAL'
                  ? 'bg-red-600 text-red-600'
                  : dashboardRiskLevel === 'ELEVATED'
                    ? 'bg-yellow-500 text-yellow-500'
                    : 'bg-green-600 text-green-600'
                }`}></div>
              <span className="dashboard-sidebar-status-text font-mono text-xs font-bold tracking-widest">
                {isSyncing ? t.syncing :
                  researchState?.status === 'error' ? t.error :
                    t.systemOnline}
              </span>

            </div>
            <div className="dashboard-sidebar-description font-mono text-xs space-y-2 border-t border-riso-ink pt-4 opacity-80">
              <p className="leading-relaxed">
                {t.subTitle}
              </p>
            </div>
          </div>

          {/* Control Panel */}
          <div className="dashboard-scan-panel bg-riso-ink text-riso-paper p-3 rough-border-sm">
            <div className="flex justify-between items-stretch mb-2">
              <div className="flex flex-col justify-between">
                <p className="dashboard-scan-label font-mono text-[10px] opacity-70 mb-1 whitespace-nowrap">{t.nextAutoScan}</p>
                <p className="font-mono text-3xl font-bold" suppressHydrationWarning>
                  <AutoScanCountdown
                    researchState={researchState}
                    pausedLabel={t.paused}
                    runningLabel={t.running}
                  />
                </p>
              </div>
              <div className="text-right flex flex-col justify-between">
                <p className="dashboard-scan-label font-mono text-[10px] opacity-70 mb-1 whitespace-nowrap">{t.sourcesTracked}</p>
                <p className="font-mono text-2xl opacity-80">
                  {(articleCounts?.cambodia || 0) + (articleCounts?.international || 0) + (articleCounts?.thailand || 0)}
                </p>
              </div>
            </div>

            {/* Sources Tracked - Visual Bar */}
            <div className="bg-riso-paper text-riso-ink p-2 rough-border-sm">

              {/* Proportional Bar */}
              <div className="flex h-3 overflow-hidden bg-black/5 border border-black/10">
                {(() => {
                  const kh = articleCounts?.cambodia || 0;
                  const intl = articleCounts?.international || 0;
                  const th = articleCounts?.thailand || 0;
                  const total = (kh + intl + th) || 1;
                  return (
                    <>
                      <div
                        className="bg-[#032EA1] transition-all duration-500"
                        style={{ width: `${(kh / total) * 100}%` }}
                        title={`Cambodia: ${kh}`}
                      />
                      <div
                        className="bg-gray-400 transition-all duration-500"
                        style={{ width: `${(intl / total) * 100}%` }}
                        title={`International: ${intl}`}
                      />
                      <div
                        className="bg-[#241D4F] transition-all duration-500"
                        style={{ width: `${(th / total) * 100}%` }}
                        title={`Thailand: ${th}`}
                      />
                    </>
                  );
                })()}
              </div>

              {/* Legend with counts & labels */}
              <div className="dashboard-source-legend flex justify-between font-mono text-[10px] font-bold pt-1.5">
                <span className="flex items-center gap-1.5 text-[#032EA1]">
                  <span className="w-2 h-2 bg-[#032EA1]"></span>
                  {t.labelKH} {articleCounts?.cambodia || 0}
                </span>
                <span className="flex items-center gap-1.5 text-gray-600">
                  <span className="w-2 h-2 bg-gray-400"></span>
                  {t.labelINTL} {articleCounts?.international || 0}
                </span>
                <span className="flex items-center gap-1.5 text-[#241D4F]">
                  <span className="w-2 h-2 bg-[#241D4F]"></span>
                  {t.labelTH} {articleCounts?.thailand || 0}
                </span>
              </div>
            </div>
          </div>

          {/* Language Selector */}
          <div className="dashboard-language-selector rough-border p-3 bg-white/50 font-mono flex flex-col gap-2">
            <div className="dashboard-selector-heading flex items-center gap-2 font-black uppercase tracking-widest text-[10px] text-riso-ink/60">
              <div className="w-4 h-[1px] bg-riso-ink/20"></div>
              {t.language}
              <div className="flex-1 h-[1px] bg-riso-ink/20"></div>
            </div>

            <div className="flex gap-2">
              {[
                { id: 'kh', label: '\u1781\u17d2\u1798\u17c2\u179a', htmlLang: 'km' },
                { id: 'en', label: 'EN', htmlLang: 'en' },
                { id: 'th', label: '\u0e44\u0e17\u0e22', htmlLang: 'th' }
              ].map((l) => (
                <button
                  key={l.id}
                  onClick={() => handleLanguageChange(l.id as Lang)}
                  aria-label={`Switch language to ${l.label}`}
                  aria-pressed={activeLanguage === l.id}
                  data-language-option={l.id}
                  className={`
                    dashboard-language-option flex-1 flex items-center justify-center py-2 px-1 border-2 active:scale-95
                    transition-[background-color,color,border-color,box-shadow,transform] duration-150 ease-out motion-reduce:duration-0
                    ${activeLanguage === l.id
                      ? 'bg-riso-ink text-riso-paper border-riso-ink shadow-[3px_3px_0px_rgba(30,58,138,0.3)]'
                      : 'bg-riso-ink/5 text-riso-ink border-transparent hover:bg-riso-ink/10 hover:border-riso-ink/20'
                    }
                  `}
                >
                  <span
                    lang={l.htmlLang}
                    className="dashboard-language-option-label whitespace-nowrap"
                  >
                    {l.label}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* View Selector */}
          <div ref={viewSelectorRef} className="dashboard-view-selector rough-border p-3 bg-riso-ink/5 font-mono flex flex-col gap-2 text-xs">
            <div className="dashboard-selector-heading flex items-center gap-2 font-black uppercase tracking-widest text-[10px] text-riso-ink/60">
              <div className="w-4 h-[1px] bg-riso-ink/20"></div>
              {t.viewMode}
              <div className="flex-1 h-[1px] bg-riso-ink/20"></div>
            </div>
            <div className="dashboard-view-options grid grid-cols-1 gap-2">
              {[
                { id: 'ANALYSIS', label: t.analysis, icon: ReportIcon, size: 22 },
                { id: 'TIMELINE', label: t.timeline, icon: TimelineIcon, size: 20 },
                { id: 'GUIDE', label: t.guide, icon: GuideIcon, size: 20 }
              ].map((mode) => (
                <button
                  key={mode.id}
                  onMouseEnter={() => {
                    if (mode.id === 'TIMELINE') warmTimeline();
                  }}
                  onFocus={() => {
                    if (mode.id === 'TIMELINE') warmTimeline();
                  }}
                  onTouchStart={() => {
                    if (mode.id === 'TIMELINE') warmTimeline();
                  }}
                  onClick={() => setViewMode(mode.id as ViewMode)}
                  data-view-option={mode.id}
                  aria-pressed={requestedViewRef.current === mode.id}
                  className="dashboard-view-button flex items-center gap-3 p-2.5 border-2 active:scale-[0.98] transition-[background-color,color,border-color,box-shadow,transform] duration-150 ease-out motion-reduce:duration-0"
                >
                  <mode.icon size={mode.size} strokeWidth={1.5} />
                  <span className="dashboard-view-option-label text-[12px] font-black uppercase tracking-wider">
                    {mode.label}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Automation Disclaimer - Technical "System Status" Look */}
          <div className="flex flex-col">
              <div className="dashboard-disclaimer relative border border-riso-ink/20 bg-riso-ink/5 p-3">
              {/* Technical Corner Accents */}
              <div className="absolute top-0 left-0 w-1.5 h-1.5 border-t border-l border-riso-ink"></div>
              <div className="absolute top-0 right-0 w-1.5 h-1.5 border-t border-r border-riso-ink"></div>
              <div className="absolute bottom-0 left-0 w-1.5 h-1.5 border-b border-l border-riso-ink"></div>
              <div className="absolute bottom-0 right-0 w-1.5 h-1.5 border-b border-r border-riso-ink"></div>

              {/* Header */}
              <div className="flex items-center gap-2 mb-2 pb-2 border-b border-riso-ink/10">
                <Gear size={11} className="text-riso-ink animate-[spin_30s_linear_infinite]" />
                <h4 className="dashboard-disclaimer-title font-bold font-mono text-xs uppercase tracking-widest text-riso-ink">
                  {t.disclaimerTitle}
                </h4>
              </div>

              {/* Body */}
                <p className="dashboard-disclaimer-body font-mono text-[13px] text-riso-ink leading-relaxed">
                {t.disclaimerBody.split(`'${t.guide}'`).map((part, i, arr) => (
                  <span key={i}>
                    {part}
                    {i < arr.length - 1 && (
                      <button
                        onClick={() => setViewMode('GUIDE')}
                        className="text-riso-ink font-bold border-b border-riso-ink hover:bg-riso-ink hover:text-riso-paper px-0.5 transition-colors cursor-pointer"
                        title={`Go to ${t.guide}`}
                      >
                        &apos;{t.guide}&apos;
                      </button>
                    )}
                  </span>
                ))}
              </p>
            </div>
          </div>
        </aside>

        {/* Main Content Grid */}
        <main ref={mainRef} className={`flex-1 grid grid-cols-1 xl:grid-cols-3 gap-6 items-stretch transition-opacity duration-150 ${isViewTransitioning ? 'opacity-0' : 'opacity-100'}`}>


          {/* ANALYSIS VIEW - Always render during measuring phase for overflow measurement */}
          <div className={`xl:col-span-3 ${(isMeasuring || viewMode === 'ANALYSIS') ? '' : 'hidden'}`}>
            <div className="dashboard-analysis flex flex-col gap-4" style={{ height: isDesktop && !forceMobile ? 'var(--dashboard-sidebar-height)' : undefined }}>
              {/* Stats Row - Fixed Height */}
              <div className="flex-none">
                <Card className="dashboard-stats-card" title={t.damageAssessment} icon={Crosshair}>

                  <div className="stats-grid grid grid-cols-2 lg:grid-cols-3 gap-3 md:gap-4">
                    {/* Displaced Civilians */}
                    <div className="dashboard-stat-box bg-riso-ink/5 py-5 px-3 md:p-4 border border-riso-ink/10 flex flex-col justify-center min-h-[140px] md:min-h-24">
                      <h4 className="dashboard-stat-label font-mono text-[12px] font-bold uppercase opacity-60 mb-3">{t.displacedCivilians}</h4>
                      <span className="font-display text-3xl md:text-5xl text-riso-ink leading-none">{(impact?.displacedCount || 0).toLocaleString('en-US')}</span>
                      {/* Trend Indicator - Show last updated instead */}
                      <div className="dashboard-stat-meta dashboard-stat-meta-muted mt-3 font-mono text-[11px] uppercase tracking-wider leading-tight">
                        {impact?.updatedAt ? (
                          <span className="block" title={`${t.lastUpdated}: ${new Intl.DateTimeFormat('en-GB', {
                            timeZone: DASHBOARD_TIME_ZONE,
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          }).format(new Date(impact.updatedAt))}`}>
                            {t.lastUpdated} {(() => {
                              const d = new Date(impact.updatedAt);
                              const dateParts = new Intl.DateTimeFormat('en-US', {
                                timeZone: DASHBOARD_TIME_ZONE,
                                month: 'numeric',
                                day: 'numeric',
                              }).formatToParts(d);
                              const day = Number(dateParts.find(part => part.type === 'day')?.value || '1');
                              const monthIndex = Number(dateParts.find(part => part.type === 'month')?.value || '1') - 1;
                              const month = lang === 'kh'
                                ? KH_MONTHS[monthIndex]
                                : lang === 'th'
                                  ? TH_MONTHS_SHORT[monthIndex]
                                  : new Intl.DateTimeFormat('en-US', { timeZone: DASHBOARD_TIME_ZONE, month: 'short' }).format(d).toUpperCase();
                              const time = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'en-GB', {
                                timeZone: DASHBOARD_TIME_ZONE,
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: lang === 'en',
                              }).format(d);
                              return <>{month} {day} <span className="hidden md:inline ml-1">{time}</span></>;
                            })()}
                          </span>
                        ) : (
                          <span>{t.estimated}</span>
                        )}
                      </div>
                    </div>

                    {/* Fatalities */}
                    <div className="dashboard-stat-box bg-riso-ink/5 py-5 px-3 md:p-4 border border-riso-ink/10 flex flex-col justify-center min-h-[140px] md:min-h-24">
                      <h4 className="dashboard-stat-label font-mono text-[12px] font-bold uppercase opacity-60 mb-3">{t.fatalities}</h4>
                      <span className="font-display text-3xl md:text-5xl text-riso-ink leading-none">{impact?.deathCount || 0}</span>
                      <div className="dashboard-stat-meta mt-3 font-mono text-[11px] text-riso-accent font-bold uppercase tracking-wider">{t.confirmedOnly}</div>
                    </div>

                    {/* Status / risk level */}
                    <div className="dashboard-stat-box col-span-2 lg:col-span-1 bg-riso-ink/5 py-5 px-3 md:p-4 border border-riso-ink/10 flex flex-col justify-center min-h-[140px] md:min-h-24">
                      <h4 className="dashboard-stat-label font-mono text-[12px] font-bold uppercase opacity-60 mb-3">{t.threatLevel}</h4>
                      <span className={`dashboard-risk-value font-display text-3xl md:text-5xl leading-none uppercase ${(impact?.riskLevel || 'Low').toUpperCase() === 'CRITICAL' ? 'text-riso-accent animate-pulse' :
                        (impact?.riskLevel || 'Low').toUpperCase() === 'ELEVATED' ? 'text-yellow-600' : 'text-green-700'
                        }`}>
                        {(impact?.riskLevel || 'Low').toUpperCase() === 'CRITICAL' ? t.critical :
                          (impact?.riskLevel || 'Low').toUpperCase() === 'ELEVATED' ? t.elevated :
                            t.low}
                      </span>
                      <div className="dashboard-stat-meta dashboard-stat-meta-muted mt-3 font-mono text-[11px] uppercase tracking-wider">{t.estimated}</div>
                    </div>
                  </div>
                </Card>
              </div>

              {/* Three Perspectives Grid - Simple 3-column on desktop */}
              <div className={isDesktop && !forceMobile ? 'flex-1 min-h-0' : ''}>
                <div
                  ref={perspectivesRef}
                  className={`perspectives-grid grid gap-4 ${isDesktop && !forceMobile ? 'h-full' : 'grid-cols-1'}`}
                  style={isDesktop && !forceMobile ? { gridTemplateColumns: `minmax(0, 1fr) minmax(0, ${neutralRatio}fr) minmax(0, 1fr)` } : undefined}
                >
                  {/* Current summary (center) */}
                  <div className="flex flex-col gap-2 order-1 xl:order-2 perspective-neutral min-h-0 min-w-0">
                    <div className="bg-riso-ink text-riso-paper py-2 px-2 text-center font-display uppercase tracking-widest text-xl flex items-center justify-center gap-2">
                      <Scale size={18} /> {t.neutralAI}
                    </div>
                    <Card className="h-full flex flex-col border-dotted border-2 !shadow-none">
                      <div ref={neutralCardRef} className="dashboard-neutral-content flex-1 flex flex-col space-y-2 min-h-0 overflow-hidden">
                        <div className="dashboard-neutral-header mb-2 flex items-center justify-between border-b border-riso-ink/10 pb-2">
                          <h3 className="dashboard-neutral-title font-display text-2xl uppercase tracking-tight leading-none">
                            {t.situationReport}
                          </h3>
                          <div className="dashboard-neutral-badge px-3 py-1.5 border border-dashed border-riso-ink/40 bg-riso-ink/[0.03] flex items-center justify-center">
                            <span className="dashboard-neutral-badge-text font-mono text-[12px] font-black uppercase tracking-[0.2em] leading-none text-riso-ink/70">
                              {t.aiSynthesis}
                            </span>
                          </div>
                        </div>

                        <div className="dashboard-neutral-summary font-mono text-[15px] leading-relaxed text-justify indent-3">
                          {getSummary(currentSummary) || t.analyzingFeeds}
                        </div>

                        {getKeyUpdates(currentSummary).length > 0 && (
                          <div className="dashboard-neutral-events mt-auto pt-2 border-t border-riso-ink/10">
                            <p className="dashboard-neutral-events-title font-bold font-mono text-[15px] mb-2 uppercase">{t.keyDevelopments}:</p>
                            <ul className="list-disc pl-4 space-y-1">
                              {getKeyUpdates(currentSummary).map((event: string, i: number) => (
                                <li key={i} className="dashboard-neutral-event font-mono text-[15px]">{event}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {/* Source Stats - Compact */}
                      </div>
                    </Card>
                  </div>

                  {/* Section 2: Cambodia Perspective - ORDER 2 ON MOBILE */}
                  <div className="flex flex-col gap-2 order-2 xl:order-1 perspective-cambodia min-h-0">
                    <div className="bg-[#032EA1] text-[#f2f0e6] p-2 text-center font-display uppercase tracking-widest text-lg flex-none">
                      {t.cambodia}
                    </div>
                    <Card className="dashboard-perspective-card flex-1 flex flex-col overflow-hidden !pb-2">
                      <div className="dashboard-perspective-content flex-1 flex flex-col space-y-3 min-h-0 pb-2">
                        <div>
                          {getPerspectiveSummary(cambodiaPerspective) ? (
                            <>
                              <p className="dashboard-side-narrative font-serif italic leading-relaxed">
                                {getPerspectiveSummary(cambodiaPerspective)}
                              </p>
                              <NarrativeSourceLine sources={cambodiaPerspective?.sourceNames} fallback={t.aiAnalysis} />
                            </>
                          ) : (
                            <p className="dashboard-local-helper font-mono text-xs opacity-50">{t.analysisPending}</p>
                          )}
                        </div>

                        {/* Military Intensity */}
                        <MilitaryIntensityGauge
                          intensity={cambodiaPerspective?.tensionScore ?? 50}
                          posture={cambodiaPerspective?.posture}
                          postureLabel={cambodiaPerspective?.postureLabel}
                          postureLabelTh={cambodiaPerspective?.postureLabelTh}
                          postureLabelKh={cambodiaPerspective?.postureLabelKh}
                          postureRationale={cambodiaPerspective?.postureReason}
                          postureRationaleTh={cambodiaPerspective?.postureReasonTh}
                          postureRationaleKh={cambodiaPerspective?.postureReasonKh}
                          lang={lang}
                        />
                        {/* Intelligence Log - Scrollable & Filterable */}
                        <IntelligenceLog
                          articles={cambodiaNews}
                          perspective="cambodia"
                          lang={lang}
                          now={clockNow}
                        />
                      </div>
                    </Card>
                  </div>

                  {/* Section 4: Thailand Perspective - ORDER 3 ON MOBILE */}
                  <div className="flex flex-col gap-2 order-3 xl:order-3 perspective-thailand min-h-0">
                    <div className="bg-[#241D4F] text-[#f2f0e6] p-2 text-center font-display uppercase tracking-widest text-lg flex-none">
                      {t.thailand}
                    </div>
                    <Card className="dashboard-perspective-card flex-1 flex flex-col overflow-hidden !pb-2">
                      <div className="dashboard-perspective-content flex-1 flex flex-col space-y-3 min-h-0 pb-2">
                        <div>
                          {getPerspectiveSummary(thailandPerspective) ? (
                            <>
                              <p className="dashboard-side-narrative font-serif italic leading-relaxed">
                                {getPerspectiveSummary(thailandPerspective)}
                              </p>
                              <NarrativeSourceLine sources={thailandPerspective?.sourceNames} fallback={t.aiAnalysis} />
                            </>
                          ) : (
                            <p className="dashboard-local-helper font-mono text-xs opacity-50">{t.analysisPending}</p>
                          )}
                        </div>

                        {/* Military Intensity */}
                        <MilitaryIntensityGauge
                          intensity={thailandPerspective?.tensionScore ?? 50}
                          posture={thailandPerspective?.posture}
                          postureLabel={thailandPerspective?.postureLabel}
                          postureLabelTh={thailandPerspective?.postureLabelTh}
                          postureLabelKh={thailandPerspective?.postureLabelKh}
                          postureRationale={thailandPerspective?.postureReason}
                          postureRationaleTh={thailandPerspective?.postureReasonTh}
                          postureRationaleKh={thailandPerspective?.postureReasonKh}
                          lang={lang}
                        />

                        {/* Intelligence Log - Scrollable & Filterable */}
                        <IntelligenceLog
                          articles={thailandNews}
                          perspective="thailand"
                          lang={lang}
                          now={clockNow}
                        />
                      </div>
                    </Card>
                  </div>
                </div> {/* End of Three Perspectives Grid */}
              </div> {/* End of perspectives container */}
            </div> {/* End of main flex container */}
          </div>

          {/* LOSSES VIEW */}
          <div className={`xl:col-span-3 ${(viewMode !== 'TIMELINE' || isMeasuring) ? 'hidden' : ''}`}>
            <div className="xl:col-span-3 flex flex-col gap-4 h-[calc(100dvh-4rem)]" style={{ height: isDesktop && !forceMobile ? 'var(--dashboard-sidebar-height)' : undefined }}>
              <Card loading={timelineLoading} className="h-full flex flex-col overflow-hidden">
                {/* Custom Header with Filter Toggle */}
                <div className="flex flex-col md:flex-row md:items-center justify-between mb-4 border-b-2 border-riso-ink/20 pb-2 flex-shrink-0 gap-2">
                  <h3 className="dashboard-timeline-heading font-display text-2xl uppercase tracking-wide text-riso-ink">{t.historicalTimeline}</h3>

                  {/* Simple box: 3 sections with 2 dividers */}
                  <div className="flex items-stretch">
                    <button
                      onClick={() => setShowMinorEvents(false)}
                      className={`dashboard-timeline-toggle-text px-3 py-1.5 text-[10px] font-mono uppercase tracking-wide transition-colors duration-200 cursor-pointer whitespace-nowrap border-2 border-r-0
                        ${!showMinorEvents ? 'bg-riso-ink text-riso-paper border-riso-ink' : 'text-riso-ink/50 hover:text-riso-ink border-riso-ink/20'}`}
                    >
                      {t.hidingMinor}
                    </button>
                    <button
                      onClick={() => setShowMinorEvents(true)}
                      className={`dashboard-timeline-toggle-text px-3 py-1.5 text-[10px] font-mono uppercase tracking-wide transition-colors duration-200 cursor-pointer whitespace-nowrap border-2
                        ${showMinorEvents ? 'bg-riso-ink text-riso-paper border-riso-ink' : 'text-riso-ink/50 hover:text-riso-ink border-riso-ink/20'}`}
                    >
                      {t.showAllEvents}
                    </button>
                    <span className="px-3 py-1.5 inline-flex items-center justify-center leading-none text-[10px] font-mono text-riso-ink/50 tabular-nums whitespace-nowrap border-2 border-l-0 border-riso-ink/20">
                      {filteredEventsCount}/{totalEventsCount}
                    </span>
                  </div>
                </div>

                {timelineLoading && timelineEvents.length === 0 ? (
                  <div className="flex-1 min-h-0" />
                ) : (!timelineEvents || timelineEvents.length === 0) ? (
                  <div className="text-center py-12 flex-1 flex flex-col justify-center items-center">
                    <p className="font-mono text-sm opacity-60">{t.noTimelineEvents}</p>
                    <p className="dashboard-local-helper font-mono text-xs opacity-40 mt-2">{t.runHistorian}</p>
                  </div>
                ) : (
                  <div ref={timelineContentRef} className={`flex flex-col h-full min-h-0 transition-opacity duration-200 ease-out ${isFilterTransitioning ? 'opacity-0' : 'opacity-100'}`}>
                    {/* --- DATE SELECTOR BAR --- */}
                    <div className="flex-none p-4 border-b border-riso-ink/10 bg-riso-ink/5 relative group">

                      {/* Date Range Header */}
                      <div className="flex justify-between items-center mb-2 px-1">
                        <span className="dashboard-timeline-date-range font-mono text-[11px] font-bold uppercase tracking-widest">
                          {timelineDates.length > 0 ? formatDate(timelineDates[0], 'short') : '-'}
                        </span>
                        <div className="h-px flex-1 bg-riso-ink/10 mx-4"></div>
                        <span className="dashboard-timeline-date-range font-mono text-[11px] font-bold uppercase tracking-widest">
                          {timelineDates.length > 0 ? formatDate(timelineDates[timelineDates.length - 1], 'short') : '-'}
                        </span>
                      </div>

                      {/* Left/Right Scroll Indicators (Visual Masks) */}
                      <div className="absolute left-0 top-10 bottom-0 w-8 bg-gradient-to-r from-riso-paper/40 to-transparent z-10 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity"></div>
                      <div className="absolute right-0 top-10 bottom-0 w-8 bg-gradient-to-l from-riso-paper/40 to-transparent z-10 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity"></div>

                      <div
                        ref={datePickerRef}
                        className="flex items-center gap-2 overflow-x-auto pb-2 scroll-auto overscroll-x-contain no-scrollbar cursor-grab"
                      >
                        {timelineDates.map((date) => {
                          const isSelected = (selectedTimelineDateRef.current ?? timelineDates[timelineDates.length - 1]) === date;
                          const count = dateCounts[date] || 0;
                          return (
                            <button
                              key={date}
                              data-date={date}
                              data-selected={isSelected ? 'true' : undefined}
                              aria-current={isSelected ? 'date' : undefined}
                              onClick={() => scrollToDate(date)}
                              className={`dashboard-timeline-date-option
                                     group flex flex-col items-center justify-center snap-center
                                     min-w-[80px] px-3 py-2 rounded-sm border-2 transition-colors duration-150 flex-shrink-0
                                     bg-riso-paper border-riso-ink/20 text-riso-ink hover:border-riso-ink/50 hover:bg-black/5
                                     data-[selected=true]:bg-riso-ink data-[selected=true]:border-riso-ink data-[selected=true]:text-riso-paper
                                     data-[selected=true]:hover:border-riso-ink data-[selected=true]:hover:bg-riso-ink
                                   `}
                            >
                              <span className="font-mono text-[10px] uppercase tracking-wider mb-1 opacity-50 group-data-[selected=true]:opacity-70">
                                {new Date(date).getFullYear()}
                              </span>
                              <span className="dashboard-timeline-date-text font-display text-xl uppercase leading-none">
                                {formatDate(date, 'short')}
                              </span>
                              <span className="text-[9px] font-mono mt-1 px-1.5 rounded-full bg-riso-ink/10 text-riso-ink group-data-[selected=true]:bg-riso-paper">
                                {count} {t.events}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* --- VIRTUALIZED TIMELINE --- */}
                    <div
                      ref={timelineScrollRef}
                      className={`flex-1 overflow-y-auto min-h-0 transition-opacity duration-150 motion-reduce:duration-0 ${isScrollJump ? 'opacity-0' : 'opacity-100'}`}
                      style={{
                        overflowAnchor: 'none',
                        transform: 'translate3d(0,0,0)',
                        WebkitOverflowScrolling: 'touch', // iOS momentum scrolling
                        overscrollBehaviorY: 'contain', // Prevent rubber-band escape to parent
                      }}
                    >
                      {/* Virtual container with total height */}
                      <div
                        ref={rowVirtualizer.containerRef}
                        className="relative w-full"
                      >
                        {/* Center Line */}
                        <div className="absolute left-4 md:left-1/2 top-0 bottom-0 w-px border-l-2 border-dashed border-riso-ink/20 transform md:-translate-x-1/2 z-0"></div>

                        <div key={showMinorEvents ? 'all' : 'key'} ref={timelineVirtualRowsRef} className="absolute inset-x-0 top-0">
                          {/* Virtualized items */}
                          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                            const item = virtualItems[virtualRow.index];
                            if (!item) return null;

                            if (item.type === 'header') {
                              // Date Header
                              return (
                                <div
                                  key={`header-${item.date}`}
                                  id={`timeline-date-${item.date}`}
                                  data-index={virtualRow.index}
                                  ref={rowVirtualizer.measureElement}
                                  className="absolute top-0 left-0 w-full z-20"
                                >
                                  <div className="bg-riso-paper border-t border-b border-riso-ink/10 py-3 px-4 md:px-8 shadow-sm">
                                    <div className="flex items-center justify-between max-w-2xl mx-auto">
                                      <div className="flex items-center gap-3">
                                        <div className="w-3 h-3 rounded-full bg-riso-ink"></div>
                                        <h3 className="dashboard-timeline-date-header font-display text-xl uppercase tracking-wide">
                                          <span className="md:hidden">{formatDate(item.date, 'weekday-short')}</span>
                                          <span className="hidden md:inline">{formatDate(item.date, 'weekday')}</span>
                                        </h3>
                                      </div>
                                      <span className="font-mono text-sm opacity-100">{item.eventsInDate} {t.reports}</span>
                                    </div>
                                  </div>
                                </div>
                              );
                            } else {
                              // Event Card
                              const event = item.event;
                              const categoryKey = event?.category?.toLowerCase();
                              const isRight = (item.eventIndex ?? 0) % 2 === 0;
                              const isImportant = (event?.importance || 0) > 75;
                              const importantCardBorder = categoryImportantCardBorders[categoryKey] || 'border-riso-accent';
                              const importantNodeRing = categoryImportantNodeRings[categoryKey] || 'ring-riso-accent';

                              return (
                                <div
                                  key={event?._id || `event-${virtualRow.index}`}
                                  data-index={virtualRow.index}
                                  ref={rowVirtualizer.measureElement}
                                  className="absolute top-0 left-0 w-full px-4 md:px-8 py-3"
                                >
                                  <div
                                    className={`relative flex md:items-center ${isRight ? 'md:flex-row' : 'md:flex-row-reverse'} flex-row ml-6 md:ml-0`}
                                  >
                                    <div className="hidden md:block flex-1"></div>

                                  {/* Center Node */}
                                  <div className="absolute left-[-2.25rem] md:left-1/2 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6 md:w-8 md:h-8 md:-translate-x-1/2 z-10">
                                    <div
                                      className={`rounded-full border-2 border-riso-paper shadow-sm cursor-pointer
                                        ${categoryColors[categoryKey] || 'bg-gray-500'}
                                        ${isImportant ? `animate-pulse ring-2 ring-offset-1 md:ring-offset-2 ${importantNodeRing}` : ''}
                                        w-6 h-6 md:w-8 md:h-8 flex items-center justify-center`}
                                      onClick={() => setSelectedEvent(event)}
                                    >
                                      {(() => {
                                        const cat = event?.category?.toLowerCase();
                                        const IconClass = "w-3 h-3 md:w-4 md:h-4 text-white drop-shadow-sm";
                                        if (cat === 'military') return <Swords className={IconClass} />;
                                        if (cat === 'diplomatic') return <Handshake className={IconClass} />;
                                        if (cat === 'humanitarian') return <Heart className={IconClass} />;
                                        if (cat === 'political') return <Landmark className={IconClass} />;
                                        return null;
                                      })()}
                                    </div>
                                  </div>

                                  {/* Connector Line */}
                                  <div className={`hidden md:block absolute top-1/2 h-px bg-riso-ink/20 w-8 md:w-16 ${isRight ? 'left-8 md:left-[calc(50%+1rem)]' : 'right-8 md:right-[calc(50%+1rem)]'}`}></div>

                                  {/* Event Card */}
                                  <div className={`flex-1 ${isRight ? 'md:pl-12' : 'md:pr-12'}`}>
                                    <div
                                      className={`relative bg-riso-paper p-3 rounded-sm border cursor-pointer group
                                        ${isImportant ? `${importantCardBorder} border-2` : 'border-riso-ink/20 dashed-border-sm'}`}
                                      onClick={() => setSelectedEvent(event)}
                                    >
                                      <div className="flex justify-between items-start mb-1">
                                        <span className={`dashboard-timeline-category-badge font-mono text-[10px] font-bold uppercase py-0.5 px-1.5 rounded text-white ${categoryColors[event?.category?.toLowerCase()] || 'bg-gray-500'}`}>
                                          {t[`cat_${event?.category?.toLowerCase()}` as keyof typeof t] || event?.category}
                                        </span>
                                        <span className="font-mono text-[10px] opacity-50">
                                          {event?.timeOfDay || 'All Day'}
                                        </span>
                                      </div>

                                      <h4 className="dashboard-timeline-event-title mb-1 font-display text-[16.5px] font-normal uppercase tracking-wide leading-[1.3]">
                                        {localizedText(lang as Lang, event?.title, event?.titleTh, event?.titleKh)}
                                      </h4>

                                      <p className="dashboard-timeline-event-description line-clamp-2 text-xs font-mono opacity-70">
                                        {localizedText(lang as Lang, event?.description, event?.descriptionTh, event?.descriptionKh)}
                                      </p>

                                      {event?.sources && event.sources.length > 0 && (
                                        <div className="mt-2 flex items-center gap-1">
                                          <div className="flex -space-x-1">
                                            {[...Array(Math.min(3, event.sources.length))].map((_, i) => (
                                              <div key={i} className="w-4 h-4 rounded-full bg-gray-200 border border-white flex items-center justify-center">
                                                <FileText size={9} strokeWidth={2} aria-hidden="true" />
                                              </div>
                                            ))}
                                          </div>
                                          <span className="text-[9px] font-mono opacity-50">+{event.sources.length} {t.sources}</span>
                                        </div>
                                      )}

                                      <div className={`absolute top-1/2 w-2 h-2 bg-riso-ink rounded-full ${isRight ? '-left-1' : '-right-1'} transform -translate-y-1/2 hidden md:block opacity-20`}></div>
                                    </div>
                                  </div>
                                  </div>
                                </div>
                              );
                            }
                          })}
                        </div>

                        {virtualItems.length === 0 && (
                          <div className="flex flex-col items-center justify-center py-20 opacity-50">
                            <div className="w-16 h-16 border-2 border-dashed border-riso-ink rounded-full flex items-center justify-center mb-4">
                              <span className="text-2xl">?</span>
                            </div>
                            <p className="font-mono text-sm">No confirmed reports.</p>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Legend - Fixed at bottom */}
                  </div>
                )}
              </Card>

              {/* --- MODAL (Kept outside loop but assumes selectedEvent is global in this scope) --- */}
              {/* Event Details Modal - Bottom Sheet with Swipe logic preserved */}
              {selectedEvent && (() => {
                const getEventTitle = (event: TimelineEvent) => {
                  return localizedText(lang as Lang, event.title, event.titleTh, event.titleKh);
                };
                const getEventDescription = (event: TimelineEvent) => {
                  return localizedText(lang as Lang, event.description, event.descriptionTh, event.descriptionKh);
                };
                const categoryColors: Record<string, string> = {
                  military: 'bg-red-500',
                  diplomatic: 'bg-blue-500',
                  humanitarian: 'bg-yellow-500',
                  political: 'bg-purple-500',
                };

                const renderInnerContent = (evt: TimelineEvent, isGhost: boolean) => {
                  if (!evt) return null;
                  const evtIndex = sortedEvents.indexOf(evt);
                  const evtHasNext = evtIndex !== -1 && evtIndex < sortedEvents.length - 1;
                  const evtHasPrev = evtIndex > 0;

                  return (
                    <div
                      className={`flex flex-col h-full w-full overflow-hidden ${isGhost ? 'absolute inset-0 z-20 bg-[#F2F2E9]' : 'relative z-10'}`}
                      style={isGhost ? { animation: 'borderClashFadeOut 200ms ease-out forwards', pointerEvents: 'none' } : {}}
                    >
                      {/* Header with Navigation */}
                      <div className="bg-riso-ink text-riso-paper p-4 flex justify-between items-start flex-shrink-0">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="text-[10px] font-mono tracking-[0.2em] uppercase opacity-70">{t.intelReport}</span>
                            <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></div>
                            <span className="text-[10px] font-mono opacity-50 ml-auto">
                              {evtIndex + 1} / {sortedEvents.length}
                            </span>
                          </div>
                          <h3 className="dashboard-timeline-modal-title font-display text-3xl leading-snug">
                            {getEventTitle(evt)}
                          </h3>
                        </div>
                        <button
                          onClick={closeModal}
                          className="p-2 hover:bg-white/10 rounded-full transition-colors ml-4"
                          aria-label="Close modal"
                        >
                          <XIcon className="w-6 h-6" />
                        </button>
                      </div>

                      {/* Scrollable Body */}
                      <div className={`p-4 md:p-6 space-y-6 flex-1 ${isGhost ? 'overflow-hidden' : 'overflow-y-auto'}`}>
                        {/* Meta Info */}
                        <div className="dashboard-timeline-modal-meta flex flex-wrap gap-4 text-xs font-mono border-b border-riso-ink/10 pb-4">
                          <div>
                            <p className="opacity-50 uppercase tracking-wider mb-1">{t.date}</p>
                            <p className="dashboard-timeline-modal-meta-date font-bold">{formatDate(evt.date, 'long')}</p>
                            {evt.timeOfDay && (
                              <p className="text-[10px] opacity-60 mt-0.5">{evt.timeOfDay}</p>
                            )}
                          </div>
                          <div>
                            <p className="opacity-50 uppercase tracking-wider mb-1">{t.impact}</p>
                            <div className="flex items-center gap-2">
                              <span className="font-bold">{evt.importance}/100</span>
                            </div>
                          </div>
                          <div>
                            <p className="opacity-50 uppercase tracking-wider mb-1">{t.category}</p>
                            <span className={`dashboard-timeline-category-badge inline-block px-2 rounded text-white text-[10px] font-bold uppercase py-0.5 ${categoryColors[evt.category?.toLowerCase()] || 'bg-gray-500'}`}>
                              {t[`cat_${evt.category?.toLowerCase()}` as keyof typeof t] || evt.category}
                            </span>
                          </div>
                        </div>

                        {/* Description */}
                        <p className="dashboard-timeline-modal-body text-base font-serif leading-relaxed text-gray-800">
                          {getEventDescription(evt)}
                        </p>

                        {/* Sources */}
                        {evt.sources?.length > 0 && (() => {
                          // Sort by credibility (highest first)
                          const sortedSources = [...evt.sources].sort((a, b) => (b.credibility || 0) - (a.credibility || 0));
                          // If 4 or fewer sources, show all. Only hide behind toggle if 5+ sources.
                          const showAllInline = sortedSources.length <= 4;
                          const topSources = showAllInline ? sortedSources : sortedSources.slice(0, 3);
                          const remainingSources = showAllInline ? [] : sortedSources.slice(3);

                          return (
                            <div className="space-y-3">
                              <p className="font-mono text-[10px] uppercase opacity-50">{t.topSources} ({evt.sources.length} {t.total})</p>

                              <div className="flex flex-wrap gap-2">
                                {topSources.map((s, idx: number) => (
                                  s.url ? (
                                    <a
                                      key={idx}
                                      href={s.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="dashboard-timeline-source-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-gray-200 rounded shadow-sm text-xs font-mono hover:bg-blue-50 hover:border-blue-200 transition-all duration-200 cursor-pointer group"
                                    >
                                      <span className="text-gray-900">{s.name}</span>
                                      <span className="opacity-40 font-bold group-hover:opacity-70">{s.credibility}%</span>
                                      <span className="opacity-30 group-hover:opacity-60 transition-opacity">↗</span>
                                    </a>
                                  ) : (
                                    <span key={idx} className="dashboard-timeline-source-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-gray-200 rounded shadow-sm text-xs font-mono">
                                      <span className="text-gray-900">{s.name}</span>
                                      <span className="opacity-40 font-bold">{s.credibility}%</span>
                                    </span>
                                  )
                                ))}

                                {/* Integrated Toggle Button */}
                                {remainingSources.length > 0 && !showAllSources && (
                                  <button
                                    onClick={() => setShowAllSources(true)}
                                    className="dashboard-local-helper inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-gray-100 border border-gray-200 rounded shadow-sm text-xs font-mono hover:bg-gray-200 transition-all duration-200 text-gray-600 hover:text-gray-900"
                                  >
                                    + {remainingSources.length} {t.moreSources}
                                  </button>
                                )}
                              </div>

                              {/* Expanded remaining sources */}
                              {remainingSources.length > 0 && showAllSources && (
                                <div className="space-y-3 pt-1">
                                  <div className="flex flex-wrap gap-2 animate-in fade-in slide-in-from-top-1 duration-300">
                                    {remainingSources.map((s, idx: number) => (
                                      s.url ? (
                                        <a
                                          key={idx + 3}
                                          href={s.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="dashboard-timeline-source-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded text-xs font-mono hover:bg-blue-50 hover:border-blue-200 transition-all duration-200 cursor-pointer group"
                                        >
                                          <span className="text-gray-800">{s.name}</span>
                                          <span className="opacity-40 font-bold group-hover:opacity-70">{s.credibility}%</span>
                                          <span className="opacity-30 group-hover:opacity-60 transition-opacity">↗</span>
                                        </a>
                                      ) : (
                                        <span key={idx + 3} className="dashboard-timeline-source-chip inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded text-xs font-mono text-gray-700">
                                          <span>{s.name}</span>
                                          <span className="opacity-40 font-bold">{s.credibility}%</span>
                                        </span>
                                      )
                                    ))}
                                  </div>

                                  <button
                                    onClick={() => setShowAllSources(false)}
                                    className="flex items-center gap-1 text-[10px] font-mono text-gray-400 hover:text-gray-600 transition-colors uppercase tracking-wider"
                                  >
                                    &uarr; {t.hide}
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Navigation Footer */}
                      <div className="bg-riso-ink/5 border-t border-riso-ink/20 p-3 flex-shrink-0">
                        <div className="flex items-center justify-between gap-4">
                          <button
                            onClick={goToPrev}
                            disabled={!evtHasPrev}
                            className={`flex items-center gap-2 px-4 py-2 rounded-lg font-mono text-sm transition-all ${evtHasPrev ? 'bg-riso-ink text-riso-paper hover:bg-riso-ink/80' : 'bg-gray-200 text-gray-400 cursor-not-allowed'}`}
                          >
                            <span>&larr;</span>
                            <span className="hidden sm:inline">{t.prev}</span>
                          </button>

                          <span className="dashboard-local-helper font-mono text-xs opacity-50">
                            {t.navHint}
                          </span>

                          <button
                            onClick={goToNext}
                            disabled={!evtHasNext}
                            className={`flex items-center gap-2 px-4 py-2 rounded-lg font-mono text-sm transition-all ${evtHasNext ? 'bg-riso-ink text-riso-paper hover:bg-riso-ink/80' : 'bg-gray-200 text-gray-400 cursor-not-allowed'}`}
                          >
                            <span className="hidden sm:inline">{t.next}</span>
                            <span>&rarr;</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                };

                return (
                  <div
                    className="fixed inset-0 z-[100] flex items-center justify-center p-4"
                    onClick={(e) => { if (e.target === e.currentTarget) closeModal(); }}
                    onKeyDown={handleKeyDown}
                    tabIndex={0}
                    ref={(el) => el?.focus()}
                    style={{
                      backgroundColor: 'rgba(0, 0, 0, 0.7)',
                      animation: isModalClosing
                        ? 'borderClashFadeOut 250ms ease-out forwards'
                        : 'borderClashFadeIn 250ms ease-out forwards',
                    }}
                  >
                    {/* Full-screen Card Modal */}
                    <div
                      className="relative bg-[#F2F2E9] w-full max-w-2xl max-h-[90vh] overflow-hidden rounded-xl border-4 border-riso-ink shadow-2xl flex flex-col"
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        // Only handle Open/Close animations on the container
                        animation: isModalClosing
                          ? 'borderClashCardOut 250ms ease-out forwards'
                          : 'borderClashCardIn 250ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
                      }}
                    >
                      {/* Main Card (always visible underneath) */}
                      {renderInnerContent(selectedEvent, false)}

                      {/* Ghost Card (fades out on top) */}
                      {isNavigating && previousEvent && renderInnerContent(previousEvent, true)}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* GUIDE VIEW - Viewport-contained like other views */}
          <div className={`xl:col-span-3 ${(viewMode !== 'GUIDE' || isMeasuring) ? 'hidden' : ''}`}>
            <div className="flex flex-col bg-riso-paper rough-border h-[calc(100dvh-4rem)]" style={{ height: isDesktop && !forceMobile ? 'var(--dashboard-sidebar-height)' : undefined }}>
              {/* Fixed header with GitHub link */}
              <div className="flex items-center justify-between p-4 border-b-2 border-riso-ink/20 flex-shrink-0">
                <h3 className="font-display uppercase text-2xl tracking-wide text-riso-ink">
                  {t.guideTitle}
                </h3>
                <a
                  href="https://github.com/South-33/BorderClash"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 font-mono text-xs opacity-60 hover:opacity-100 transition-opacity"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 0c-6.626 0-12 5.373-12 12 0 5.302 3.438 9.8 8.207 11.387.599.111.793-.261.793-.577v-2.234c-3.338.726-4.033-1.416-4.033-1.416-.546-1.387-1.333-1.756-1.333-1.756-1.089-.745.083-.729.083-.729 1.205.084 1.839 1.237 1.839 1.237 1.07 1.834 2.807 1.304 3.492.997.107-.775.418-1.305.762-1.604-2.665-.305-5.467-1.334-5.467-5.931 0-1.311.469-2.381 1.236-3.221-.124-.303-.535-1.524.117-3.176 0 0 1.008-.322 3.301 1.23.957-.266 1.983-.399 3.003-.404 1.02.005 2.047.138 3.006.404 2.291-1.552 3.297-1.23 3.297-1.23.653 1.653.242 2.874.118 3.176.77.84 1.235 1.911 1.235 3.221 0 4.609-2.807 5.624-5.479 5.921.43.372.823 1.102.823 2.222v3.293c0 .319.192.694.801.576 4.765-1.589 8.199-6.086 8.199-11.386 0-6.627-5.373-12-12-12z" />
                  </svg>
                  <span className="hidden sm:inline">GitHub</span>
                </a>
              </div>
              {/* Scrollable content */}
              <div className="flex-1 overflow-y-auto p-4">
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">

                  {/* LEFT COLUMN: CRITICAL LITERACY */}
                  <div className="space-y-8">
                    {/* Trust No One Warning */}
                    <div className="border-4 border-double border-riso-ink relative overflow-hidden bg-riso-ink/5">
                      <div className="p-6 relative z-10">
                        <h3 className="font-display text-3xl uppercase tracking-tighter mb-4 flex items-center gap-3">
                          <ScanEye className="w-10 h-10 text-riso-ink" strokeWidth={1.5} /> {t.trustWarning}
                        </h3>
                        <p className="dashboard-guide-lead font-mono text-sm leading-relaxed font-medium">
                          {t.trustWarningDesc}
                        </p>
                      </div>
                    </div>

                    {/* Anti-Propaganda Checklist */}
                    <div>
                      <h4 className="dashboard-guide-section-title font-mono text-sm font-bold uppercase border-b-2 border-riso-ink pb-2 mb-4">{t.verificationChecklist}</h4>
                      <ul className="grid grid-cols-1 gap-2 font-mono text-xs">
                        {[
                          { icon: Globe, text: t.checkSources },
                          { icon: Camera, text: t.lookForEvidence },
                          { icon: Scale, text: t.considerBias },
                          { icon: Calendar, text: t.checkDates },
                          { icon: AlertTriangle, text: t.emotionalManipulation }
                        ].map((item, i) => (
                          <li key={i} className="flex items-center gap-3 p-3 bg-white/40 border border-riso-ink/20 hover:border-riso-ink transition-all cursor-crosshair group">
                            <div className="w-8 h-8 border border-riso-ink flex items-center justify-center bg-white group-hover:bg-riso-ink group-hover:text-white transition-colors flex-shrink-0">
                              <item.icon className="w-4 h-4" strokeWidth={2} />
                            </div>
                            <span className="dashboard-guide-check-item text-sm font-medium tracking-tight">
                              {item.text}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Deepfake Warning */}
                    <div className="border-l-4 border-riso-accent pl-4 py-2 bg-riso-accent/5">
                      <h5 className="font-display text-lg text-riso-accent mb-1">{t.aiWarning}</h5>
                      <p className="dashboard-guide-warning-desc font-mono text-[10px] opacity-70 mb-2">{t.aiWarningDesc}</p>
                      <div className="dashboard-local-helper flex gap-2 text-xs font-mono font-bold text-riso-accent">
                        <span>{t.dfTip1}</span>
                      </div>
                    </div>
                  </div>

                  {/* RIGHT COLUMN: HOW IT WORKS */}
                  <div className="space-y-8">
                    <div>
                      <h4 className="font-display text-xl uppercase mb-6 flex items-center gap-2">
                        <span className="w-2 h-2 bg-riso-ink rounded-full"></span>
                        {t.howItWorks}
                      </h4>

                      <div className="relative space-y-12 pl-8 before:absolute before:left-[14px] before:top-2 before:bottom-2 before:w-[2px] before:bg-riso-ink/20 before:border-l before:border-r before:border-riso-ink/10">
                        {/* Step 1: Curator */}
                        <div className="relative">
                          <div className="absolute -left-[34px] top-0 bg-riso-paper border-2 border-riso-ink text-riso-ink font-bold font-mono text-xs px-1 py-0.5">01</div>
                          <h5 className="font-mono font-black uppercase mb-2 tracking-widest text-[#032EA1]">{t.curatorRole}</h5>
                          <p className="dashboard-guide-role-desc font-mono text-sm opacity-80 leading-relaxed max-w-prose">{t.curatorDesc}</p>
                        </div>

                        {/* Step 2: Verifier */}
                        <div className="relative">
                          <div className="absolute -left-[34px] top-0 bg-riso-paper border-2 border-riso-ink text-riso-ink font-bold font-mono text-xs px-1 py-0.5">02</div>
                          <h5 className="font-mono font-black uppercase mb-2 tracking-widest text-[#032EA1]">{t.verifierRole}</h5>
                          <p className="dashboard-guide-role-desc font-mono text-sm opacity-80 leading-relaxed max-w-prose">{t.verifierDesc}</p>
                        </div>

                        {/* Step 3: Historian */}
                        <div className="relative">
                          <div className="absolute -left-[34px] top-0 bg-riso-paper border-2 border-riso-ink text-riso-ink font-bold font-mono text-xs px-1 py-0.5">03</div>
                          <h5 className="font-mono font-black uppercase mb-2 tracking-widest text-[#032EA1]">{t.historianRole}</h5>
                          <p className="dashboard-guide-role-desc font-mono text-sm opacity-80 leading-relaxed max-w-prose">{t.historianDesc}</p>
                        </div>

                        {/* Step 4: Synth */}
                        <div className="relative">
                          <div className="absolute -left-[34px] top-0 bg-riso-paper border-2 border-riso-ink text-riso-ink font-bold font-mono text-xs px-1 py-0.5">04</div>
                          <h5 className="font-mono font-black uppercase mb-2 tracking-widest text-[#032EA1]">{t.synthRole}</h5>
                          <p className="dashboard-guide-role-desc font-mono text-sm opacity-80 leading-relaxed max-w-prose">{t.synthDesc}</p>
                        </div>
                      </div>
                    </div>

                    {/* Stateless Approach Badge */}
                    <div className="mt-8 bg-riso-ink text-riso-paper p-6 text-center transform rotate-1 hover:rotate-0 transition-transform cursor-crosshair">
                      <h3 className="font-display text-2xl uppercase mb-2">{t.statelessApproach}</h3>
                      <p className="dashboard-guide-stateless-desc font-mono text-xs opacity-80">{t.statelessDesc}</p>
                    </div>
                  </div> {/* End of right column */}
                </div> {/* End of grid */}

                {/* BOTTOM ROW: SIDE-BY-SIDE EQUAL HEIGHT */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-8 mt-8">
                  {/* Left: Fact vs Propaganda */}
                  <div className="space-y-4">
                    <h4 className="dashboard-guide-section-title font-mono text-sm font-bold uppercase border-b-2 border-riso-ink pb-2 mb-4 flex items-center gap-2">
                      {t.factVsPropaganda}
                    </h4>
                    <div className="grid grid-cols-1 gap-0 border-2 border-riso-ink/10 bg-white/30 h-[calc(100%-3rem)] content-start">
                      {/* Comparison 1 */}
                      <div className="dashboard-guide-compare-block p-4 font-mono text-xs space-y-2 border-b-2 border-dashed border-riso-ink/10 hover:bg-white transition-colors">
                        <p className="text-[#188d45] flex gap-3 font-bold"><span className="opacity-50">[FACT]</span> {t.fact1}</p>
                        <p className="text-[#b91c1c] flex gap-3 font-bold opacity-80"><span className="opacity-50">[SPIN]</span> {t.propaganda1}</p>
                      </div>
                      {/* Comparison 2 */}
                      <div className="dashboard-guide-compare-block p-4 font-mono text-xs space-y-2 hover:bg-white transition-colors flex-1">
                        <p className="text-[#188d45] flex gap-3 font-bold"><span className="opacity-50">[FACT]</span> {t.fact2}</p>
                        <p className="text-[#b91c1c] flex gap-3 font-bold opacity-80"><span className="opacity-50">[SPIN]</span> {t.propaganda2}</p>
                      </div>
                    </div>
                  </div>

                  {/* Right: Scores Meaning */}
                  <div className="space-y-4">
                    <h4 className="dashboard-guide-section-title font-mono text-sm font-bold uppercase border-b-2 border-riso-ink pb-2 mb-4 flex items-center gap-2">
                      {t.understandingScores}
                    </h4>
                    <div className="grid grid-cols-1 gap-0 border-2 border-riso-ink/10 bg-white/30 h-[calc(100%-3rem)] content-start">
                      {[
                        { color: "bg-green-500", text: t.scoreHigh },
                        { color: "bg-yellow-500", text: t.scoreMid },
                        { color: "bg-red-500", text: t.scoreLow }
                      ].map((score, i) => (
                        <div key={i} className={`dashboard-guide-score-row p-4 font-mono text-xs flex items-center gap-3 hover:bg-white transition-colors ${i !== 2 ? 'border-b-2 border-dashed border-riso-ink/10' : ''}`}>
                          <div className={`w-3 h-3 rounded-full ${score.color} flex-shrink-0`}></div>
                          <p className="font-bold opacity-80">{score.text}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div> {/* End of scrollable content */}
            </div> {/* End of inner flex container */}
          </div> {/* End of GUIDE outer container */}
        </main>
        {/* Decorative footer elements */}
        <div className="fixed bottom-4 right-4 hidden lg:block">
        </div>
      </div >
      {/* Bottom spacer - flexes equally with top */}
      < div />
    </div >
  );
}

export function DashboardClient(props: DashboardClientProps) {
  return (
    <DashboardErrorBoundary>
      <DashboardClientInner {...props} />
    </DashboardErrorBoundary>
  );
}
