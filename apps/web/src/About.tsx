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
      다운로드 페이지 <ExternalLink size={14} aria-hidden="true" />
    </>
  );
  return (
    <div role="region" className="about-update" aria-label="업데이트">
      <div>
        <strong role="status">
          {updates?.supported === false ? 'GitHub에서 최신 버전을 확인하세요.' : updates?.status}
        </strong>
        {updates?.supported && (
          <p>버전 확인 시 GitHub에 연결합니다. 업무 내용은 보내지 않습니다.</p>
        )}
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
            업데이트 확인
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
          브라우저를 열지 못했습니다. 아래 주소를 복사해 브라우저에서 여세요.
          <code>{downloads}</code>
        </p>
      )}
    </div>
  );
}

function Changes({ release }: { release: Release }) {
  return (
    <ul className="about-changes">
      {release.changes.map((item, i) => (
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
            <span>{release.status}</span>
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
          <p>현재 버전 v{productVersion} · MIT 라이선스</p>
        </div>
      </header>
      <UpdateActions />
      <div className="about-tabs" role="group" aria-label="앱 정보 항목">
        <button type="button" aria-pressed={!notices} onClick={() => showNotices(false)}>
          <History size={16} aria-hidden="true" /> 변경 이력
        </button>
        <button type="button" aria-pressed={notices} onClick={() => showNotices(true)}>
          <Scale size={16} aria-hidden="true" /> 오픈소스 고지
        </button>
      </div>
      {notices ? (
        <Suspense fallback={<p role="status">오픈소스 고지문을 불러오고 있습니다.</p>}>
          <Notices />
        </Suspense>
      ) : (
        <ReleaseHistory />
      )}
    </div>
  );
}
