/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { Search, Loader2, ExternalLink, ChevronDown, ChevronUp } from 'lucide-react';

const SPARQL_ENDPOINT = 'https://tunismed.wikibase.cloud/query/sparql';
const ENTITY_BASE = 'https://tunismed.wikibase.cloud/entity/';

const SPARQL_PREFIXES = `
PREFIX wd: <https://tunismed.wikibase.cloud/entity/>
PREFIX wdt: <https://tunismed.wikibase.cloud/prop/direct/>
PREFIX p: <https://tunismed.wikibase.cloud/prop/>
PREFIX ps: <https://tunismed.wikibase.cloud/prop/statement/>
PREFIX pq: <https://tunismed.wikibase.cloud/prop/qualifier/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
`.trim();

type LangCode = 'en' | 'fr' | 'ar';

interface ArticleData {
  id: string;
  titles: Record<string, string>;
  labels: Record<string, string>;
  abstracts: Record<string, string>;
  authors: string[];
  volume: string;
  issue: string;
  startPage: string;
  endPage: string;
  pages: string;
  pubDate: string;
  pmid: string;
  wikidata: string;
  url?: string;
  language?: string;
  keywords: Record<string, Record<string, string>>;
  specialties: Record<string, Record<string, string>>;
}

interface SparqlBindingValue {
  type: string;
  value: string;
  datatype?: string;
  'xml:lang'?: string;
}

type SparqlBinding = Record<string, SparqlBindingValue>;

const escapeSparqlString = (val: string): string =>
  val
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');

async function runSparqlQuery(query: string): Promise<SparqlBinding[]> {
  const url = `${SPARQL_ENDPOINT}?query=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/sparql-results+json' },
  });

  if (!res.ok) {
    let errorMsg = 'Failed to fetch from TunisMed Wikibase SPARQL service.';
    try {
      const errorData = await res.text();
      if (errorData) errorMsg += ` Details: ${errorData.substring(0, 120)}`;
    } catch {
      // ignore
    }
    throw new Error(errorMsg);
  }

  const data = await res.json();
  return data.results?.bindings || [];
}

function pickLocalizedValue(map: Record<string, string>, preferredLang: LangCode): string {
  if (map[preferredLang]) return map[preferredLang];
  for (const lang of ['fr', 'en', 'ar']) {
    if (map[lang]) return map[lang];
  }
  const firstKey = Object.keys(map)[0];
  return firstKey ? map[firstKey] : '';
}

function formatPageRange(startPage: string, endPage: string): string {
  if (startPage && endPage) {
    return startPage === endPage ? startPage : `${startPage}-${endPage}`;
  }
  return startPage || endPage || '';
}

export default function App() {
  const [searchMode, setSearchMode] = useState<'toc' | 'search'>('toc');
  const [displayLang, setDisplayLang] = useState<LangCode>('fr');
  const [titleQuery, setTitleQuery] = useState('');
  const [authorQuery, setAuthorQuery] = useState('');
  const [conceptQuery, setConceptQuery] = useState('');
  const [volume, setVolume] = useState('86');
  const [issue, setIssue] = useState('2');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [articles, setArticles] = useState<ArticleData[]>([]);
  const [expandedAbstracts, setExpandedAbstracts] = useState<Record<string, boolean>>({});

  const toggleAbstract = (id: string) => {
    setExpandedAbstracts((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const fetchArticles = async () => {
    if (searchMode === 'toc') {
      const trimmedVol = volume.trim();
      if (!trimmedVol) {
        setError('Please provide a volume.');
        return;
      }
      if (!/^\d+(\.\d+)?$/.test(trimmedVol)) {
        setError('Please provide a valid numeric volume (e.g. 86).');
        return;
      }
    } else {
      if (!titleQuery.trim() && !authorQuery.trim() && !conceptQuery.trim()) {
        setError('Please provide at least a title word, an author name, or a keyword/specialty.');
        return;
      }
    }

    setLoading(true);
    setError(null);
    setArticles([]);
    setExpandedAbstracts({});

    try {
      let idQuery = '';

      if (searchMode === 'toc') {
        const trimmedVol = volume.trim();
        const trimmedIssue = issue.trim();
        const issueClause = trimmedIssue
          ? `?article wdt:P14 "${escapeSparqlString(trimmedIssue)}" .`
          : '';

        idQuery = `
${SPARQL_PREFIXES}

SELECT DISTINCT ?article WHERE {
  ?article wdt:P15 wd:Q2 .
  ?article wdt:P6 "${trimmedVol}"^^xsd:decimal .
  ${issueClause}
} LIMIT 500
        `.trim();
      } else {
        const trimmedTitle = titleQuery.trim().toLowerCase();
        const trimmedAuthor = authorQuery.trim().toLowerCase();
        const trimmedConcept = conceptQuery.trim().toLowerCase();

        const titleClause = trimmedTitle
          ? `{ ?article wdt:P1 ?searchTitle . } UNION { ?article rdfs:label ?searchTitle . }
  FILTER(CONTAINS(LCASE(STR(?searchTitle)), "${escapeSparqlString(trimmedTitle)}"))`
          : '';

        const authorClause = trimmedAuthor
          ? `?article wdt:P2 ?searchAuthor .
  FILTER(CONTAINS(LCASE(STR(?searchAuthor)), "${escapeSparqlString(trimmedAuthor)}"))`
          : '';

        const conceptClause = trimmedConcept
          ? `{ ?article wdt:P13 ?searchConcept . } UNION { ?article wdt:P18 ?searchConcept . }
  ?searchConcept rdfs:label ?searchConceptLabel .
  FILTER(CONTAINS(LCASE(STR(?searchConceptLabel)), "${escapeSparqlString(trimmedConcept)}"))`
          : '';

        idQuery = `
${SPARQL_PREFIXES}

SELECT DISTINCT ?article WHERE {
  ?article wdt:P15 wd:Q2 .
  ${titleClause}
  ${authorClause}
  ${conceptClause}
} LIMIT 500
        `.trim();
      }

      const idBindings = await runSparqlQuery(idQuery);

      if (idBindings.length === 0) {
        if (searchMode === 'toc') {
          setError(
            issue.trim()
              ? `No articles found for Volume ${volume.trim()}, Issue ${issue.trim()}.`
              : `No articles found for Volume ${volume.trim()}.`
          );
        } else {
          setError('No articles found matching your search criteria.');
        }
        setLoading(false);
        return;
      }

      const articleIds = idBindings.map((b) => {
        const uri = b.article.value;
        return uri.substring(uri.lastIndexOf('/') + 1);
      });

      const articleMap = new Map<string, ArticleData>();
      const authorMap = new Map<string, { name: string; rank: number }[]>();
      const dateIsEdtf = new Map<string, boolean>();

      for (const id of articleIds) {
        articleMap.set(id, {
          id,
          titles: {},
          labels: {},
          abstracts: {},
          authors: [],
          volume: '',
          issue: '',
          startPage: '',
          endPage: '',
          pages: '',
          pubDate: '',
          pmid: '',
          wikidata: '',
          keywords: {},
          specialties: {},
        });
        authorMap.set(id, []);
      }

      const batchSize = 50;
      for (let i = 0; i < articleIds.length; i += batchSize) {
        const batchIds = articleIds.slice(i, i + batchSize);
        const valuesClause = batchIds.map((id) => `wd:${id}`).join(' ');

        const metadataQuery = `
${SPARQL_PREFIXES}

SELECT ?article ?volume ?issue ?startPage ?endPage ?pubDate (DATATYPE(?pubDate) AS ?pubDateType) ?pmid ?wikidata ?url ?langLabel WHERE {
  VALUES ?article { ${valuesClause} }
  OPTIONAL { ?article wdt:P6 ?volume . }
  OPTIONAL { ?article wdt:P14 ?issue . }
  OPTIONAL { ?article wdt:P8 ?startPage . }
  OPTIONAL { ?article wdt:P17 ?endPage . }
  OPTIONAL { ?article wdt:P5 ?pubDate . }
  OPTIONAL { ?article wdt:P9 ?pmid . }
  OPTIONAL { ?article wdt:P16 ?wikidata . }
  OPTIONAL { ?article wdt:P11 ?url . }
  OPTIONAL {
    ?article wdt:P4 ?lang .
    ?lang rdfs:label ?langLabel .
    FILTER(LANG(?langLabel) IN ("en", "fr", "ar"))
  }
}
        `.trim();

        const textsQuery = `
${SPARQL_PREFIXES}

SELECT ?article ?kind ?text (LANG(?text) AS ?lang) WHERE {
  VALUES ?article { ${valuesClause} }
  {
    ?article wdt:P1 ?text .
    BIND("p1" AS ?kind)
  } UNION {
    ?article rdfs:label ?text .
    BIND("label" AS ?kind)
  } UNION {
    ?article wdt:P12 ?text .
    BIND("abstract" AS ?kind)
  }
}
        `.trim();

        const authorsQuery = `
${SPARQL_PREFIXES}

SELECT ?article ?author ?rank WHERE {
  VALUES ?article { ${valuesClause} }
  ?article p:P2 ?stmt .
  ?stmt ps:P2 ?author .
  OPTIONAL { ?stmt pq:P3 ?rank . }
}
        `.trim();

        const conceptsQuery = `
${SPARQL_PREFIXES}

SELECT ?article ?kind ?concept ?conceptLabel (LANG(?conceptLabel) AS ?lang) WHERE {
  VALUES ?article { ${valuesClause} }
  {
    ?article wdt:P13 ?concept .
    BIND("keyword" AS ?kind)
  } UNION {
    ?article wdt:P18 ?concept .
    BIND("specialty" AS ?kind)
  }
  OPTIONAL {
    ?concept rdfs:label ?conceptLabel .
    FILTER(LANG(?conceptLabel) IN ("en", "fr", "ar"))
  }
}
        `.trim();

        const [metaRows, textRows, authorRows, conceptRows] = await Promise.all([
          runSparqlQuery(metadataQuery),
          runSparqlQuery(textsQuery),
          runSparqlQuery(authorsQuery),
          runSparqlQuery(conceptsQuery),
        ]);

        for (const row of metaRows) {
          const uri = row.article?.value;
          if (!uri) continue;
          const id = uri.substring(uri.lastIndexOf('/') + 1);
          const item = articleMap.get(id);
          if (!item) continue;

          if (row.volume?.value && !item.volume) item.volume = row.volume.value;
          if (row.issue?.value && !item.issue) item.issue = row.issue.value;
          if (row.startPage?.value && !item.startPage) item.startPage = row.startPage.value;
          if (row.endPage?.value && !item.endPage) item.endPage = row.endPage.value;
          if (row.pmid?.value && !item.pmid) item.pmid = row.pmid.value;
          if (row.wikidata?.value && !item.wikidata) item.wikidata = row.wikidata.value;
          if (row.url?.value && !item.url) item.url = row.url.value;
          if (row.langLabel?.value && !item.language) item.language = row.langLabel.value;

          if (row.pubDate?.value) {
            const isEdtf = row.pubDateType?.value === 'http://www.w3.org/2001/XMLSchema#edtf';
            const cleanedDate = isEdtf
              ? row.pubDate.value
              : row.pubDate.value.replace(/^[+-]/, '').split('T')[0];

            if (isEdtf || !dateIsEdtf.get(id)) {
              item.pubDate = cleanedDate;
              if (isEdtf) dateIsEdtf.set(id, true);
            }
          }
        }

        for (const row of textRows) {
          const uri = row.article?.value;
          if (!uri || !row.text?.value) continue;
          const id = uri.substring(uri.lastIndexOf('/') + 1);
          const item = articleMap.get(id);
          if (!item) continue;

          const lang = row.lang?.value || row.text['xml:lang'] || 'und';
          const kind = row.kind?.value;
          if (kind === 'p1') {
            item.titles[lang] = row.text.value;
          } else if (kind === 'label') {
            item.labels[lang] = row.text.value;
          } else if (kind === 'abstract') {
            item.abstracts[lang] = row.text.value;
          }
        }

        for (const row of authorRows) {
          const uri = row.article?.value;
          if (!uri || !row.author?.value) continue;
          const id = uri.substring(uri.lastIndexOf('/') + 1);
          const list = authorMap.get(id);
          if (!list) continue;

          const rank = row.rank?.value ? parseFloat(row.rank.value) : Number.MAX_SAFE_INTEGER;
          const name = row.author.value;
          if (!list.some((a) => a.name === name && a.rank === rank)) {
            list.push({ name, rank });
          }
        }

        for (const row of conceptRows) {
          const uri = row.article?.value;
          const conceptUri = row.concept?.value;
          if (!uri || !conceptUri) continue;
          const id = uri.substring(uri.lastIndexOf('/') + 1);
          const conceptId = conceptUri.substring(conceptUri.lastIndexOf('/') + 1);
          const item = articleMap.get(id);
          if (!item) continue;

          const target = row.kind?.value === 'specialty' ? item.specialties : item.keywords;
          if (!target[conceptId]) target[conceptId] = {};
          const lang = row.lang?.value || row.conceptLabel?.['xml:lang'] || 'und';
          target[conceptId][lang] = row.conceptLabel?.value || conceptId;
        }
      }

      const finalArticles: ArticleData[] = Array.from(articleMap.values()).map((item) => {
        const sortedAuthors = (authorMap.get(item.id) || [])
          .sort((a, b) => a.rank - b.rank)
          .map((a) => a.name);

        return {
          ...item,
          authors: sortedAuthors,
          pages: formatPageRange(item.startPage, item.endPage),
        };
      });

      finalArticles.sort((a, b) => {
        if (searchMode === 'toc') {
          const aIssue = parseInt(a.issue, 10) || 0;
          const bIssue = parseInt(b.issue, 10) || 0;
          if (aIssue !== bIssue) return aIssue - bIssue;
          const aPage = parseInt(a.startPage, 10) || 0;
          const bPage = parseInt(b.startPage, 10) || 0;
          return aPage - bPage;
        }
        const aVol = parseFloat(a.volume) || 0;
        const bVol = parseFloat(b.volume) || 0;
        if (bVol !== aVol) return bVol - aVol;
        const aIssue = parseInt(a.issue, 10) || 0;
        const bIssue = parseInt(b.issue, 10) || 0;
        if (aIssue !== bIssue) return aIssue - bIssue;
        const aPage = parseInt(a.startPage, 10) || 0;
        const bPage = parseInt(b.startPage, 10) || 0;
        return aPage - bPage;
      });

      setArticles(finalArticles);
    } catch (err: unknown) {
      console.error(err);
      const message =
        err instanceof Error ? err.message : 'An error occurred fetching the data.';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchArticles();
  }, []);

  const getArticleTitle = (article: ArticleData): string => {
    return (
      pickLocalizedValue(article.titles, displayLang) ||
      pickLocalizedValue(article.labels, displayLang) ||
      `Unknown Title (${article.id})`
    );
  };

  const getConceptLabels = (concepts: Record<string, Record<string, string>>): string[] => {
    return Object.values(concepts)
      .map((langMap) => pickLocalizedValue(langMap, displayLang))
      .filter(Boolean);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans p-6 md:p-12">
      <div className="max-w-5xl mx-auto">
        <header className="mb-10 text-center">
          <img
            src="https://raw.githubusercontent.com/csisc/LaTunisieMedicale/refs/heads/main/img/tunismed.png"
            alt="La Tunisie Médicale"
            className="h-24 w-auto mx-auto mb-4 object-contain"
          />
          <h1 className="text-4xl font-semibold tracking-tight mb-2">La Tunisie Médicale</h1>
          <p className="text-slate-500 mb-8 font-medium">
            Article Explorer from 1911 to 2008 via{' '}
            <a
              href="https://tunismed.wikibase.cloud/"
              target="_blank"
              rel="noreferrer"
              className="text-blue-600 hover:underline"
            >
              TunisMed Wikibase
            </a>{' '}
            (SPARQL)
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4 mb-6">
            <div className="bg-slate-200 p-1 rounded-xl inline-flex">
              <button
                onClick={() => setSearchMode('toc')}
                className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                  searchMode === 'toc'
                    ? 'bg-white shadow-sm text-blue-700'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Table of Contents
              </button>
              <button
                onClick={() => setSearchMode('search')}
                className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${
                  searchMode === 'search'
                    ? 'bg-white shadow-sm text-blue-700'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Search by Keyword
              </button>
            </div>

            <div className="bg-slate-200 p-1 rounded-xl inline-flex" aria-label="Display language">
              {(['fr', 'en', 'ar'] as LangCode[]).map((lang) => (
                <button
                  key={lang}
                  onClick={() => setDisplayLang(lang)}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold uppercase transition-colors ${
                    displayLang === lang
                      ? 'bg-white shadow-sm text-blue-700'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white p-4 rounded-2xl shadow-sm border border-slate-200 inline-flex flex-wrap items-center justify-center gap-4 max-w-full">
            {searchMode === 'toc' ? (
              <>
                <div className="flex items-center gap-2">
                  <label htmlFor="volume" className="text-sm font-semibold text-slate-700">
                    Volume
                  </label>
                  <input
                    id="volume"
                    type="text"
                    value={volume}
                    onChange={(e) => setVolume(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && fetchArticles()}
                    className="w-20 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-center"
                    placeholder="86"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label htmlFor="issue" className="text-sm font-semibold text-slate-700">
                    Issue (Optional)
                  </label>
                  <input
                    id="issue"
                    type="text"
                    value={issue}
                    onChange={(e) => setIssue(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && fetchArticles()}
                    className="w-24 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-center"
                    placeholder="2"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <label htmlFor="titleQuery" className="text-sm font-semibold text-slate-700">
                    Title Word
                  </label>
                  <input
                    id="titleQuery"
                    type="text"
                    value={titleQuery}
                    onChange={(e) => setTitleQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && fetchArticles()}
                    className="w-32 sm:w-44 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    placeholder="e.g. cancer"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label htmlFor="authorQuery" className="text-sm font-semibold text-slate-700">
                    Author
                  </label>
                  <input
                    id="authorQuery"
                    type="text"
                    value={authorQuery}
                    onChange={(e) => setAuthorQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && fetchArticles()}
                    className="w-32 sm:w-44 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    placeholder="e.g. ben"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <label htmlFor="conceptQuery" className="text-sm font-semibold text-slate-700">
                    Keyword
                  </label>
                  <input
                    id="conceptQuery"
                    type="text"
                    value={conceptQuery}
                    onChange={(e) => setConceptQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && fetchArticles()}
                    className="w-32 sm:w-44 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    placeholder="e.g. lipome"
                  />
                </div>
              </>
            )}
            <button
              onClick={fetchArticles}
              disabled={loading}
              className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded-lg font-medium transition-colors disabled:opacity-50"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              {searchMode === 'toc' ? 'Fetch TOC' : 'Search'}
            </button>
          </div>
        </header>

        {error && (
          <div className="bg-red-50 text-red-700 p-4 rounded-xl mb-8 text-center border border-red-100">
            {error}
          </div>
        )}

        {!loading && articles.length > 0 && (
          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="px-6 py-3 bg-slate-50/70 border-b border-slate-200 text-xs font-medium text-slate-500 flex items-center justify-between">
              <span>
                {articles.length} {articles.length === 1 ? 'article' : 'articles'} found
              </span>
              <a
                href="https://tunismed.wikibase.cloud/wiki/Data_Model"
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 hover:underline inline-flex items-center gap-1"
              >
                Data Model <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-6 py-4 font-semibold">Pages</th>
                    <th className="px-6 py-4 font-semibold">Article</th>
                    <th className="px-6 py-4 font-semibold">Date</th>
                    <th className="px-6 py-4 font-semibold text-right">Links</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {articles.map((article) => {
                    const title = getArticleTitle(article);
                    const abstract = pickLocalizedValue(article.abstracts, displayLang);
                    const specialties = getConceptLabels(article.specialties);
                    const keywords = getConceptLabels(article.keywords);
                    const isExpanded = !!expandedAbstracts[article.id];

                    return (
                      <tr key={article.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-6 py-4 whitespace-nowrap font-mono text-slate-500 align-top">
                          <div>{article.pages || '-'}</div>
                          {(searchMode === 'search' || !issue.trim()) && article.volume && (
                            <div className="text-xs text-slate-400 mt-1">
                              Vol. {article.volume}
                              {article.issue ? `, No. ${article.issue}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-6 py-4 align-top">
                          <div
                            className="font-semibold text-slate-900 mb-1 leading-snug"
                            dir={displayLang === 'ar' ? 'rtl' : 'ltr'}
                          >
                            {article.url ? (
                              <a
                                href={article.url}
                                target="_blank"
                                rel="noreferrer"
                                className="hover:text-blue-600 hover:underline"
                              >
                                {title}
                              </a>
                            ) : (
                              title
                            )}
                          </div>
                          {article.authors.length > 0 && (
                            <div className="text-slate-500 text-xs mb-1">
                              {article.authors.join(', ')}
                            </div>
                          )}
                          {(specialties.length > 0 || keywords.length > 0 || article.language) && (
                            <div className="text-slate-400 text-xs flex flex-wrap gap-x-3 gap-y-0.5 mt-1">
                              {article.language && <span>Lang: {article.language}</span>}
                              {specialties.length > 0 && (
                                <span>Specialty: {specialties.join(', ')}</span>
                              )}
                              {keywords.length > 0 && (
                                <span>Keywords: {keywords.join(', ')}</span>
                              )}
                            </div>
                          )}
                          {abstract && (
                            <div className="mt-2">
                              <button
                                type="button"
                                onClick={() => toggleAbstract(article.id)}
                                className="text-xs font-medium text-blue-600 hover:text-blue-800 inline-flex items-center gap-1"
                              >
                                {isExpanded ? (
                                  <>
                                    Hide abstract <ChevronUp className="w-3 h-3" />
                                  </>
                                ) : (
                                  <>
                                    Show abstract <ChevronDown className="w-3 h-3" />
                                  </>
                                )}
                              </button>
                              {isExpanded && (
                                <p
                                  className="mt-1.5 text-xs text-slate-600 leading-relaxed bg-slate-50 p-3 rounded-lg border border-slate-100"
                                  dir={displayLang === 'ar' ? 'rtl' : 'ltr'}
                                >
                                  {abstract}
                                </p>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-slate-500 align-top">
                          {article.pubDate || '-'}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-right align-top">
                          <div className="flex items-center justify-end gap-3">
                            {article.pmid && (
                              <a
                                href={`https://pubmed.ncbi.nlm.nih.gov/${article.pmid}/`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-blue-600 hover:text-blue-800 font-medium inline-flex items-center gap-1 text-xs"
                              >
                                PubMed <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            {article.wikidata && (
                              <a
                                href={`https://www.wikidata.org/wiki/${article.wikidata}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-slate-500 hover:text-slate-700 font-medium inline-flex items-center gap-1 text-xs"
                              >
                                Wikidata <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            <a
                              href={`${ENTITY_BASE}${article.id}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-slate-400 hover:text-slate-600 inline-flex items-center gap-1 text-xs"
                            >
                              {article.id} <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <footer className="mt-16 pb-8 text-center bg-transparent w-full">
        <p className="mb-4 text-xs font-semibold tracking-wider text-slate-500 uppercase">
          Powered by
        </p>
        <div className="flex justify-center items-center gap-6 sm:gap-10 flex-wrap opacity-80 hover:opacity-100 transition-opacity">
          <img
            src="https://raw.githubusercontent.com/csisc/LaTunisieMedicale/refs/heads/main/img/wikidata.png"
            alt="Wikidata"
            className="h-10 w-auto object-contain hover:scale-105 transition-transform"
          />
          <img
            src="https://raw.githubusercontent.com/csisc/LaTunisieMedicale/refs/heads/main/img/stsm.png"
            alt="Société Tunisienne des Sciences Médicales"
            className="h-10 w-auto object-contain hover:scale-105 transition-transform"
          />
          <img
            src="https://raw.githubusercontent.com/csisc/LaTunisieMedicale/refs/heads/main/img/ant.png"
            alt="Académie Nationale de Médecine"
            className="h-10 w-auto object-contain hover:scale-105 transition-transform"
          />
          <img
            src="https://raw.githubusercontent.com/csisc/LaTunisieMedicale/refs/heads/main/img/ais.png"
            alt="AI Studio"
            className="h-10 w-auto object-contain hover:scale-105 transition-transform"
          />
          <img
            src="https://raw.githubusercontent.com/csisc/LaTunisieMedicale/refs/heads/main/img/wikibase.png"
            alt="Wikibase Cloud"
            className="h-10 w-auto object-contain hover:scale-105 transition-transform"
          />
        </div>
      </footer>
    </div>
  );
}
