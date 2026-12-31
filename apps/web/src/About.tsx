import { t as tr, language } from './i18n.ts';
import { lazy, Suspense, useContext, useState } from 'react';
import { Box, ChevronDown, ExternalLink, History, RefreshCw, Scale } from 'lucide-react';
import { productName, productVersion } from '../../../packages/contracts/product.ts';
import { readReleases, type Release } from '../../../packages/contracts/releases.ts';
import changelog from '../../../CHANGELOG.md?raw';
import { api } from './api';
import { UpdateContext } from './Updates';
import { downloads } from './updateCheck';
import './about.css';

const releases = readReleases(changelog);
const Notices = lazy(() => import('./ThirdPartyNotices'));

function UpdateActions() {
  const updates = useContext(UpdateContext);
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  async function open() {
    if (opening) return;
    setOpening(true);
    setFailed(false);
    try {
      const result = await api<{ opened: boolean }>('/updates/open', {
        body: {},
        key: crypto.randomUUID(),
      });
      setFailed(result.opened !== true);
    } catch {
      setFailed(true);
    } finally {
      setOpening(false);
    }
  }
  const label = (
    <>
      {tr('desk.downloads')} <ExternalLink size={14} aria-hidden="true" />
    </>
  );
  return (
    <div role="region" className="about-update" aria-label={tr('desk.updates')}>
      <div>
        <strong role="status">
          {updates?.supported === false
            ? tr('desk.checkGithubForTheLatestVersion')
            : updates?.status}
        </strong>
        {updates?.supported && <p>{tr('desk.checkingForUpdatesConnectsToGithubNoTask')}</p>}
      </div>
      <div className="about-update-actions">
        {updates?.supported && (
          <button
            type="button"
            className="outline"
            onClick={updates.check}
            disabled={!updates.connected || updates.checking}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {tr('desk.checkForUpdates')}
          </button>
        )}
        {updates?.supported === false ? (
          <a className="outline" href={downloads} target="_blank" rel="noopener noreferrer">
            {label}
          </a>
        ) : (
          <button
            type="button"
            className={updates?.latest ? 'primary' : 'outline'}
            onClick={open}
            disabled={opening || !updates?.local}
          >
            {label}
          </button>
        )}
      </div>
      {failed && (
        <p role="alert">
          {tr('desk.couldntOpenABrowserCopyTheAddressBelow')}
          <code>{downloads}</code>
        </p>
      )}
    </div>
  );
}

function Changes({ release }: { release: Release }) {
  const english = language() === 'en';
  const changes =
    english && release.version === '1.3.0'
      ? [
          { title: tr('tasks.reportResults'), description: tr('tasks.reportRelease') },
          { title: tr('tasks.reviewChanges'), description: tr('tasks.changesRelease') },
          { title: tr('tasks.externalWork'), description: tr('tasks.detailsRelease') },
        ]
      : english && release.version === '1.2.0'
        ? [
            { title: tr('tasks.recordExternal'), description: tr('tasks.externalRelease') },
            { title: tr('tasks.externalReview'), description: tr('tasks.externalReviewRelease') },
          ]
        : english && release.version === '1.1.0'
          ? [
              { title: tr('desk.languagePreferences'), description: tr('desk.newProfiles') },
              { title: tr('desk.teamAliases'), description: tr('desk.newTeamAliases') },
              { title: tr('desk.tasksAndChat'), description: tr('desk.futureRuns') },
              { title: tr('desk.checksAndStatus'), description: tr('desk.statusPolicy') },
            ]
          : release.changes;
  return (
    <ul className="about-changes" lang={changes === release.changes ? 'ko' : 'en'}>
      {changes.map((item, i) => (
        <li key={i}>
          <strong>{item.title}</strong>
          <p>{item.description}</p>
        </li>
      ))}
    </ul>
  );
}

function ReleaseHistory() {
  return (
    <div className="about-releases">
      {releases.map((release, i) => {
        const label = (
          <>
            <strong>v{release.version}</strong>
            {release.date && <time dateTime={release.date}>{release.date}</time>}
            <span>{tr(release.status === '공개' ? 'desk.published' : 'desk.unpublished')}</span>
          </>
        );
        return i === 0 ? (
          <article key={release.version}>
            <h3>{label}</h3>
            <Changes release={release} />
          </article>
        ) : (
          <details key={release.version}>
            <summary>
              {label}
              {language() === 'en' && !['1.1.0', '1.2.0', '1.3.0'].includes(release.version) && (
                <small lang="ko">한국어</small>
              )}
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <Changes release={release} />
          </details>
        );
      })}
    </div>
  );
}

export default function About() {
  const [notices, showNotices] = useState(false);
  return (
    <div className="app-about">
      <header className="about-brand">
        <span>
          <Box size={23} aria-hidden="true" />
        </span>
        <div>
          <h2>{productName}</h2>
          <p>
            {tr('desk.currentVersionV')}
            {productVersion} {tr('desk.mitLicense')}
          </p>
        </div>
      </header>
      <UpdateActions />
      <div className="about-tabs" role="group" aria-label={tr('desk.aboutThisApp')}>
        <button type="button" aria-pressed={!notices} onClick={() => showNotices(false)}>
          <History size={16} aria-hidden="true" /> {tr('desk.releaseNotes')}
        </button>
        <button type="button" aria-pressed={notices} onClick={() => showNotices(true)}>
          <Scale size={16} aria-hidden="true" /> {tr('desk.openSourceNotices')}
        </button>
      </div>
      {notices ? (
        <Suspense fallback={<p role="status">{tr('desk.loadingOpenSourceNotices')}</p>}>
          <Notices />
        </Suspense>
      ) : (
        <ReleaseHistory />
      )}
    </div>
  );
}
