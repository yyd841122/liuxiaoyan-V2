/**
 * Multi-profile storage client with atomic local-disk persistence via server/local_server.py
 * and transparent localStorage fallback when opened statically.
 *
 * Also bridges per-profile Godot localStorage isolation (/p/<profileId>/) to disk so
 * clearing browser cache never loses either child's game progress.
 */

const LS_PROFILES_KEY = 'lxy_yilin_profiles_v2';
const LS_STATE_PREFIX = 'lxy_yilin_state_v2:';

export class StorageClient {
  constructor() {
    this.serverOnline = false;
    this.lanIp = '127.0.0.1';
    this.dataDir = '';
  }

  async init() {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.ok) {
          this.serverOnline = true;
          this.lanIp = data.lanIp || '127.0.0.1';
          this.dataDir = data.dataDir || '';
        }
      }
    } catch {
      this.serverOnline = false;
    }
    return this.serverOnline;
  }

  getProfileIdFromUrl() {
    const m = location.pathname.match(/^\/p\/([a-zA-Z0-9_-]{1,48})(?:\/|$)/);
    return m ? m[1] : null;
  }

  async listProfiles() {
    if (this.serverOnline) {
      const res = await fetch('/api/profiles', { cache: 'no-store' });
      const data = await res.json();
      if (data.ok) return { activeId: data.activeId, profiles: data.profiles };
    }
    const raw = localStorage.getItem(LS_PROFILES_KEY);
    if (raw) return JSON.parse(raw);
    const seed = {
      activeId: 'junior_7',
      profiles: [
        { id: 'junior_7', name: '初一学习者', avatar: '🦊', stage: 'junior_new', gradeLabel: '初一 · 译林2024新版', defaultBookId: 'yl_2024_7a', dailyGoal: 15, summary: {} },
        { id: 'senior_1', name: '高一学习者', avatar: '🦅', stage: 'senior', gradeLabel: '高一 · 译林新教材', defaultBookId: 'yl_hs_b1', dailyGoal: 20, summary: {} },
      ],
    };
    localStorage.setItem(LS_PROFILES_KEY, JSON.stringify(seed));
    return seed;
  }

  async saveProfile(profile) {
    if (this.serverOnline) {
      const res = await fetch('/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '保存档案失败');
      return data.profile;
    }
    const doc = await this.listProfiles();
    const id = profile.id || `kid_${Date.now()}`;
    const rec = { ...profile, id, updatedAt: new Date().toISOString() };
    const idx = doc.profiles.findIndex(p => p.id === id);
    if (idx >= 0) doc.profiles[idx] = { ...doc.profiles[idx], ...rec };
    else doc.profiles.push(rec);
    if (profile.setActive) doc.activeId = id;
    localStorage.setItem(LS_PROFILES_KEY, JSON.stringify(doc));
    return rec;
  }

  async deleteProfile(id) {
    if (this.serverOnline) {
      const res = await fetch(`/api/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '删除失败');
      return data;
    }
    const doc = await this.listProfiles();
    if (doc.profiles.length <= 1) throw new Error('至少需保留一个学习者档案');
    doc.profiles = doc.profiles.filter(p => p.id !== id);
    if (doc.activeId === id) doc.activeId = doc.profiles[0].id;
    localStorage.setItem(LS_PROFILES_KEY, JSON.stringify(doc));
    localStorage.removeItem(LS_STATE_PREFIX + id);
    return { ok: true, activeId: doc.activeId };
  }

  async setActiveProfile(id) {
    if (this.serverOnline) {
      await fetch('/api/profiles/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
    } else {
      const doc = await this.listProfiles();
      doc.activeId = id;
      localStorage.setItem(LS_PROFILES_KEY, JSON.stringify(doc));
    }
  }

  async loadState(profileId) {
    if (this.serverOnline) {
      const res = await fetch(`/api/profiles/${encodeURIComponent(profileId)}/state`, { cache: 'no-store' });
      const data = await res.json();
      if (data.ok && data.state) return data.state;
    }
    const raw = localStorage.getItem(LS_STATE_PREFIX + profileId);
    if (raw) return JSON.parse(raw);
    return null;
  }

  async saveState(profileId, state) {
    try { localStorage.setItem(LS_STATE_PREFIX + profileId, JSON.stringify(state)); } catch {}
    if (this.serverOnline) {
      const res = await fetch(`/api/profiles/${encodeURIComponent(profileId)}/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '保存失败');
    }
  }

  async loadParentReports() {
    if (this.serverOnline) {
      const res = await fetch('/api/parent-summary', { cache: 'no-store' });
      const data = await res.json();
      if (data.ok) return data.reports;
    }
    const { profiles } = await this.listProfiles();
    return profiles.map(p => ({
      profile: p,
      state: JSON.parse(localStorage.getItem(LS_STATE_PREFIX + p.id) || 'null') || {},
    }));
  }

  /**
   * Sync original Godot localStorage keys under /p/<profileId>/ with local disk
   * so Godot progress is also backed up to local_data/profiles/<profileId>/godot_storage.json.
   */
  godotNamespacePrefix(profileId) {
    return `liuxiaoyan-action:pages:/p/${profileId}/:`;
  }

  async restoreGodotStorageFromDisk(profileId) {
    if (!this.serverOnline) return;
    try {
      const res = await fetch(`/api/profiles/${encodeURIComponent(profileId)}/godot-storage`, { cache: 'no-store' });
      const data = await res.json();
      if (!data.ok || !data.files) return;
      const prefix = this.godotNamespacePrefix(profileId);
      // Only restore if browser namespace is currently empty so we never clobber fresher unsynced data
      let hasLocal = false;
      for (let i = 0; i < localStorage.length; i++) {
        if (localStorage.key(i)?.startsWith(prefix)) { hasLocal = true; break; }
      }
      if (!hasLocal) {
        for (const [k, v] of Object.entries(data.files)) {
          localStorage.setItem(prefix + k, String(v));
        }
      }
    } catch {}
  }

  async backupGodotStorageToDisk(profileId) {
    if (!this.serverOnline) return;
    const prefix = this.godotNamespacePrefix(profileId);
    const files = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        files[k.slice(prefix.length)] = localStorage.getItem(k);
      }
    }
    if (!Object.keys(files).length) return;
    try {
      await fetch(`/api/profiles/${encodeURIComponent(profileId)}/godot-storage`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files }),
      });
    } catch {}
  }

  async exportSingleProfile(profileId) {
    if (this.serverOnline) {
      await this.backupGodotStorageToDisk(profileId);
      const res = await fetch(`/api/profiles/${encodeURIComponent(profileId)}/export`, { cache: 'no-store' });
      return await res.json();
    }
    const { profiles } = await this.listProfiles();
    const profile = profiles.find(p => p.id === profileId);
    const studyState = await this.loadState(profileId);
    return { ok: true, exportType: 'single-profile', exportedAt: new Date().toISOString(), profile, studyState, godotStorage: {} };
  }

  async exportAllProfiles() {
    if (this.serverOnline) {
      const res = await fetch('/api/export-all', { cache: 'no-store' });
      return await res.json();
    }
    const { activeId, profiles } = await this.listProfiles();
    const bundle = [];
    for (const p of profiles) {
      bundle.push({ profile: p, studyState: await this.loadState(p.id), godotStorage: {} });
    }
    return { ok: true, exportType: 'family-all', exportedAt: new Date().toISOString(), activeId, bundle };
  }

  async importBackup(payload) {
    if (this.serverOnline) {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '导入失败');
      return data;
    }
    const entries = payload.exportType === 'single-profile'
      ? [{ profile: payload.profile, studyState: payload.studyState }]
      : (payload.bundle || []);
    for (const e of entries) {
      if (!e.profile?.id) continue;
      await this.saveProfile(e.profile);
      if (e.studyState) await this.saveState(e.profile.id, e.studyState);
    }
    return { ok: true, imported: entries.map(e => e.profile?.id).filter(Boolean) };
  }
}
