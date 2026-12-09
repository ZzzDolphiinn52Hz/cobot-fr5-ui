import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Cable,
  Check,
  Code2,
  Copy,
  Loader2,
  Radio,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { Pill, Segmented } from '../components/ui/Card';
import { RobotVendorLogo } from '../components/brand/RobotVendorLogo';
import {
  CONNECTOR_CATEGORY_LABELS,
  ROBOT_CONNECTOR_CATALOG,
  findProfileByDriverKey,
  type ConnectorCategory,
  type RobotConnectorProfile,
} from '../data/robotConnectors';
import { useRobotStore } from '../stores/robotStore';

interface AppliedPreviewDriver {
  profileId: string;
  model: string;
  host: string;
  port: string;
  safetyMode: 'read_only' | 'supervised';
  switchedAt: string;
}

const CATEGORY_ORDER: ConnectorCategory[] = ['all', 'cobot', 'industrial', 'ros2', 'simulation'];

export const Connector: React.FC = () => {
  const status = useRobotStore((s) => s.status);
  const systemInfo = useRobotStore((s) => s.systemInfo);

  const liveDriverKey = (systemInfo?.driver ?? status.driver ?? 'fairino').toLowerCase();
  const liveProfile = useMemo(() => findProfileByDriverKey(liveDriverKey), [liveDriverKey]);

  const [category, setCategory] = useState<ConnectorCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProfileId, setSelectedProfileId] = useState<string>(liveProfile.id);

  const selectedProfile = useMemo<RobotConnectorProfile>(
    () => ROBOT_CONNECTOR_CATALOG.find((item) => item.id === selectedProfileId) ?? ROBOT_CONNECTOR_CATALOG[0],
    [selectedProfileId],
  );

  const [selectedModel, setSelectedModel] = useState<string>(liveProfile.defaultModel);
  const [host, setHost] = useState<string>(status.controller_ip ?? liveProfile.defaultHost);
  const [port, setPort] = useState<string>(liveProfile.defaultPort);
  const [safetyMode, setSafetyMode] = useState<'read_only' | 'supervised'>('read_only');

  const [appliedPreview, setAppliedPreview] = useState<AppliedPreviewDriver | null>(null);
  const [switching, setSwitching] = useState(false);
  const [showYamlPreview, setShowYamlPreview] = useState(false);
  const [copiedYaml, setCopiedYaml] = useState(false);

  const activeProfile = useMemo(() => {
    if (appliedPreview) {
      return (
        ROBOT_CONNECTOR_CATALOG.find((item) => item.id === appliedPreview.profileId) ?? liveProfile
      );
    }
    return liveProfile;
  }, [appliedPreview, liveProfile]);

  const activeModel = appliedPreview?.model ?? activeProfile.defaultModel;

  const filteredCatalog = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ROBOT_CONNECTOR_CATALOG.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (!q) return true;
      const haystack = [
        item.vendor,
        item.seriesName,
        item.backendDriverKey,
        item.protocol,
        ...item.models,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [category, searchQuery]);

  const handleSelectProfile = (profile: RobotConnectorProfile) => {
    setSelectedProfileId(profile.id);
    setSelectedModel(profile.defaultModel);
    setHost(
      profile.id === liveProfile.id && status.controller_ip
        ? status.controller_ip
        : profile.defaultHost,
    );
    setPort(profile.defaultPort);
    setCopiedYaml(false);
  };

  const handleApplyDriverSwitch = () => {
    setSwitching(true);
    window.setTimeout(() => {
      setAppliedPreview({
        profileId: selectedProfile.id,
        model: selectedModel,
        host: host.trim() || selectedProfile.defaultHost,
        port: port.trim() || selectedProfile.defaultPort,
        safetyMode,
        switchedAt: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      });
      setSwitching(false);
    }, 250);
  };

  const handleResetToLive = () => {
    setAppliedPreview(null);
    handleSelectProfile(liveProfile);
  };

  const yamlSnippet = useMemo(() => {
    const cleanHost = host.trim() || selectedProfile.defaultHost;
    const cleanPort = port.trim() || selectedProfile.defaultPort;
    return [
      `robot:`,
      `  vendor: "${selectedProfile.vendor}"`,
      `  model: "${selectedModel}"`,
      `  driver: "${selectedProfile.backendDriverKey}"`,
      `  driver_module: "${selectedProfile.driverModule}"`,
      `connection:`,
      `  endpoint: "${cleanHost}"`,
      `  port: "${cleanPort}"`,
      `safety:`,
      `  read_only: ${safetyMode === 'read_only' ? 'true' : 'false'}`,
    ].join('\n');
  }, [host, port, safetyMode, selectedModel, selectedProfile]);

  const handleCopyYaml = async () => {
    try {
      await navigator.clipboard.writeText(yamlSnippet);
      setCopiedYaml(true);
      window.setTimeout(() => setCopiedYaml(false), 1800);
    } catch {
      // Clipboard API unavailable in headless test context
    }
  };

  const isSelectedCurrentlyActive =
    activeProfile.id === selectedProfile.id && activeModel === selectedModel;

  return (
    <div className="space-y-4 pb-2">
      {/* Compact Active Driver Bar */}
      <section className="ks-panel-ai flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-4">
          <RobotVendorLogo
            profileId={activeProfile.id}
            vendor={activeProfile.vendor}
            size="lg"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-brand text-lg font-bold text-[#F1F5F9]">
                {activeProfile.vendor}
              </h2>
              <span className="text-sm font-medium text-[#5EEAD4]">{activeModel}</span>
              {appliedPreview ? (
                <Pill tone="info">
                  <Sparkles className="h-3 w-3" />
                  UI Preview · {appliedPreview.switchedAt}
                </Pill>
              ) : (
                <Pill tone={status.connected ? 'ok' : 'muted'}>
                  <Radio className="h-3 w-3" />
                  {status.connected ? 'Active' : 'Standby'}
                </Pill>
              )}
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs text-[#A5BACB]">
              <span>Driver:</span>
              <code className="telekin-data rounded bg-[#091827]/90 px-2 py-0.5 font-semibold text-[#5EEAD4]">
                {activeProfile.backendDriverKey}
              </code>
            </div>
          </div>
        </div>

        {appliedPreview && (
          <button
            type="button"
            onClick={handleResetToLive}
            className="ks-btn-secondary inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-[#F1F5F9]"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#00C9B7]" />
            Reset to Backend Driver
          </button>
        )}
      </section>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left: Minimal Brand Grid (Logo + Brand Name Only) */}
        <section className="ks-panel flex flex-col p-4 xl:col-span-8">
          <div className="flex flex-col gap-3 border-b border-[#25465D]/65 pb-3.5 md:flex-row md:items-center md:justify-between">
            <div className="relative flex-1 md:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#849AAF]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search robot brand..."
                aria-label="Search robot connectors"
                className="ks-input h-9 w-full pl-8 pr-8 text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#849AAF] hover:text-[#F1F5F9]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <Segmented
                ariaLabel="Filter robots by category"
                value={category}
                onChange={setCategory}
                options={CATEGORY_ORDER.map((cat) => ({
                  id: cat,
                  label: CONNECTOR_CATEGORY_LABELS[cat],
                }))}
              />
            </div>
          </div>

          {filteredCatalog.length === 0 ? (
            <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#25465D] bg-[#091827]/60 px-6 py-12 text-center">
              <p className="text-sm font-semibold text-[#E2E8F0]">No matching robot brands</p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setCategory('all');
                }}
                className="ks-btn-secondary mt-3 rounded-lg px-3 py-1.5 text-xs font-semibold"
              >
                Show All Robots
              </button>
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-2 gap-3.5 sm:grid-cols-3 2xl:grid-cols-4">
              {filteredCatalog.map((profile) => {
                const isSelected = profile.id === selectedProfile.id;
                const isActive = profile.id === activeProfile.id;

                return (
                  <button
                    key={profile.id}
                    type="button"
                    onClick={() => handleSelectProfile(profile)}
                    aria-pressed={isSelected}
                    className={`group relative flex flex-col items-center justify-center gap-3 rounded-2xl border px-4 py-5 text-center transition-all ${
                      isSelected
                        ? 'border-[#00C9B7] bg-gradient-to-b from-[#12314A] to-[#0A1E30] shadow-[0_0_24px_-6px_rgba(0,201,183,0.45)]'
                        : 'border-[#25465D]/70 bg-[#091827]/85 hover:border-[#365C78] hover:bg-[#0E2235]'
                    }`}
                  >
                    {isActive && (
                      <span
                        title="Active driver"
                        className="absolute right-3 top-3 h-2.5 w-2.5 rounded-full bg-[#22C55E] shadow-[0_0_8px_rgba(34,197,94,0.9)]"
                      />
                    )}

                    <RobotVendorLogo
                      profileId={profile.id}
                      vendor={profile.vendor}
                      size="card"
                      className="transition-transform duration-150 group-hover:scale-105"
                    />

                    <span className="font-brand text-sm font-bold tracking-tight text-[#F1F5F9]">
                      {profile.vendor}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Focused Auto-Driver Setup Panel */}
        <section className="ks-panel flex flex-col p-5 xl:col-span-4 xl:self-start">
          <div className="flex flex-col items-center gap-2.5 border-b border-[#25465D]/65 pb-4 text-center">
            <RobotVendorLogo
              profileId={selectedProfile.id}
              vendor={selectedProfile.vendor}
              size="lg"
            />
            <h3 className="font-brand text-lg font-bold text-[#F1F5F9]">
              {selectedProfile.vendor}
            </h3>
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs">
              <span className="rounded-md border border-[#25465D] bg-[#091827] px-2 py-0.5 font-medium text-[#CBD5E1]">
                {selectedModel}
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#00C9B7]" />
              <code className="telekin-data rounded-md border border-[#00C9B7]/45 bg-[#00C9B7]/12 px-2 py-0.5 font-semibold text-[#5EEAD4]">
                {selectedProfile.backendDriverKey}
              </code>
            </div>
          </div>

          <div className="mt-4 space-y-3.5">
            <div>
              <label
                htmlFor="connector-model-select"
                className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#A5BACB]"
              >
                Robot Model
              </label>
              <select
                id="connector-model-select"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="ks-input h-9 w-full px-3 text-xs font-medium"
              >
                {selectedProfile.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="col-span-2">
                <label
                  htmlFor="connector-host-input"
                  className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#A5BACB]"
                >
                  {selectedProfile.hostLabel}
                </label>
                <input
                  id="connector-host-input"
                  type="text"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  placeholder={selectedProfile.defaultHost}
                  className="ks-input telekin-data h-9 w-full px-3 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="connector-port-input"
                  className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#A5BACB]"
                >
                  Port
                </label>
                <input
                  id="connector-port-input"
                  type="text"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  placeholder={selectedProfile.defaultPort}
                  className="ks-input telekin-data h-9 w-full px-3 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSafetyMode('read_only')}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-all ${
                  safetyMode === 'read_only'
                    ? 'border-[#00C9B7]/75 bg-[#00C9B7]/14 text-[#F1F5F9]'
                    : 'border-[#25465D] bg-[#091827] text-[#849AAF] hover:border-[#365C78] hover:text-[#CBD5E1]'
                }`}
              >
                Read-Only
              </button>
              <button
                type="button"
                onClick={() => setSafetyMode('supervised')}
                className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-all ${
                  safetyMode === 'supervised'
                    ? 'border-amber-400/75 bg-amber-500/14 text-[#F1F5F9]'
                    : 'border-[#25465D] bg-[#091827] text-[#849AAF] hover:border-[#365C78] hover:text-[#CBD5E1]'
                }`}
              >
                Supervised Motion
              </button>
            </div>
          </div>

          <div className="mt-5 space-y-2.5 border-t border-[#25465D]/65 pt-4">
            <button
              type="button"
              onClick={handleApplyDriverSwitch}
              disabled={switching}
              className="ks-btn-primary flex h-10 w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-60"
            >
              {switching ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Switching Driver...
                </>
              ) : isSelectedCurrentlyActive ? (
                <>
                  <Check className="h-4 w-4" />
                  Driver Active ({selectedProfile.backendDriverKey})
                </>
              ) : (
                <>
                  <Cable className="h-4 w-4" />
                  Select &amp; Switch Driver ({selectedProfile.backendDriverKey})
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowYamlPreview((prev) => !prev)}
              className="ks-btn-secondary flex h-9 w-full items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#CBD5E1]"
            >
              <Code2 className="h-3.5 w-3.5 text-[#00C9B7]" />
              {showYamlPreview ? 'Hide Config Preview' : 'Preview robot_config.yaml'}
            </button>

            {showYamlPreview && (
              <div className="rounded-xl border border-[#25465D]/80 bg-[#06111D] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="telekin-data text-[11px] font-semibold text-[#849AAF]">
                    config/robot_config.yaml
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyYaml()}
                    className="inline-flex items-center gap-1 rounded-md border border-[#25465D] bg-[#0D2032] px-2 py-0.5 text-[11px] font-medium text-[#CBD5E1] hover:border-[#00C9B7]/60 hover:text-[#F1F5F9]"
                  >
                    {copiedYaml ? (
                      <>
                        <Check className="h-3 w-3 text-[#00C9B7]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="telekin-data overflow-x-auto text-[11px] leading-relaxed text-[#93C5FD]">
                  {yamlSnippet}
                </pre>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
