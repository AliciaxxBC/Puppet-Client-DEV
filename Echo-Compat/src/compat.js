/* Echo Puppet Size Compat — Puppet Client / Echo compatibility guard.
 * Pure helpers plus one Mod SDK registration. Installs no hooks, no timers,
 * no DOM, no storage and no network. Reads Bondage Club / Mod SDK globals
 * dynamically so load order (Puppet Client first or later, Echo first or
 * later) cannot hide an active Puppet Client height hook.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const PREFIX = "[Echo Puppet Size Compat]";

  const MOD_IDENTITY = Object.freeze({
    name: "EchoPuppetSizeCompat",
    fullName: "Echo Puppet Size Compatibility",
    version: "1.0.0",
    repository: "https://github.com/AliciaxxBC/Puppet-Client-DEV"
  });
  const PUPPET_CLIENT_MOD_NAME = "PuppetClient";
  const ECHO_MOD_NAME = "服装拓展";
  const ECHO_FULL_NAME = "Echo的服装拓展";
  const FALLBACK_GROUP = "额外身高_Luzi";
  const REGISTRATION_KEY = "EchoPuppetSizeCompatMod";

  function isPresent(value) {
    return value !== null && value !== undefined &&
      (typeof value === "object" || typeof value === "function");
  }

  function sdk() {
    try {
      const candidate = ROOT.bcModSdk;
      if (!candidate || typeof candidate !== "object") return null;
      if (typeof candidate.registerMod !== "function") return null;
      if (typeof candidate.getModsInfo !== "function") return null;
      return candidate;
    } catch (error) {
      return null;
    }
  }

  function mods(candidateSdk) {
    try {
      const source = candidateSdk && typeof candidateSdk === "object"
        ? candidateSdk
        : sdk();
      if (!source || typeof source.getModsInfo !== "function") return [];
      const list = source.getModsInfo();
      if (!Array.isArray(list)) return [];
      return list.filter(entry => entry && typeof entry === "object");
    } catch (error) {
      return [];
    }
  }

  function isPuppetClientLoaded(candidateSdk) {
    try {
      const list = mods(candidateSdk);
      for (const entry of list) {
        if (entry && entry.name === PUPPET_CLIENT_MOD_NAME) return true;
      }
      if (isPresent(ROOT.PuppetClientModSDK)) return true;
      if (isPresent(ROOT.PuppetClientPuppetSizeShared)) return true;
      if (isPresent(ROOT.PuppetClientPuppetSizeWardrobe)) return true;
      if (isPresent(ROOT.PuppetClientPuppetSizeBC)) return true;
      if (isPresent(ROOT.PuppetClientPuppetSize)) return true;
      if (isPresent(ROOT.PuppetClientPuppetFeatures)) return true;
      return false;
    } catch (error) {
      return false;
    }
  }

  // Cheap hook-time check: real Puppet Client installs its bootstrap global
  // before its feature hooks, so absence of every runtime global means no
  // Puppet Client hook can be active. Avoids Mod SDK allocations on Echo-only
  // render/preview paths (getPatchingInfo/getModsInfo rebuild Maps/arrays).
  function isPuppetClientRuntimePresent() {
    try {
      if (isPresent(ROOT.PuppetClientModSDK)) return true;
      if (isPresent(ROOT.PuppetClientPuppetSizeShared)) return true;
      if (isPresent(ROOT.PuppetClientPuppetSizeWardrobe)) return true;
      if (isPresent(ROOT.PuppetClientPuppetSizeBC)) return true;
      if (isPresent(ROOT.PuppetClientPuppetSize)) return true;
      if (isPresent(ROOT.PuppetClientPuppetFeatures)) return true;
      return false;
    } catch (error) {
      return false;
    }
  }

  function isPuppetClientHookActive(candidateSdk, functionName) {
    if (typeof functionName !== "string" || !functionName) return false;
    if (!isPuppetClientRuntimePresent()) return false;
    let source = null;
    try {
      source = candidateSdk && typeof candidateSdk === "object"
        ? candidateSdk
        : sdk();
    } catch (error) {
      source = null;
    }
    if (!source || typeof source.getPatchingInfo !== "function") {
      return isPuppetClientLoaded(source);
    }
    try {
      const map = source.getPatchingInfo();
      if (!map || typeof map.get !== "function") return isPuppetClientLoaded(source);
      const entry = map.get(functionName);
      if (!entry || typeof entry !== "object") return false;
      if (Array.isArray(entry.hookedByMods)) {
        return entry.hookedByMods.includes(PUPPET_CLIENT_MOD_NAME);
      }
      if (Array.isArray(entry.hooks)) {
        return entry.hooks.some(hook => hook && hook.mod === PUPPET_CLIENT_MOD_NAME);
      }
      return isPuppetClientLoaded(source);
    } catch (error) {
      return isPuppetClientLoaded(source);
    }
  }

  function isEchoModRegistered(candidateSdk) {
    try {
      const list = mods(candidateSdk);
      for (const entry of list) {
        if (!entry) continue;
        if (entry.name === ECHO_MOD_NAME || entry.fullName === ECHO_FULL_NAME) return true;
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  function hasEchoGroup() {
    try {
      const shared = ROOT.EchoPuppetSizeCompatShared;
      const groupName = shared && typeof shared.ASSET_GROUP === "string" && shared.ASSET_GROUP
        ? shared.ASSET_GROUP
        : FALLBACK_GROUP;
      const groups = ROOT.AssetGroup;
      if (!Array.isArray(groups)) return false;
      for (const group of groups) {
        if (group && typeof group === "object" && group.Name === groupName) return true;
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  function registerMod(candidateSdk) {
    let source = null;
    try {
      source = candidateSdk && typeof candidateSdk === "object" ? candidateSdk : null;
    } catch (error) {
      source = null;
    }
    if (!source || typeof source.registerMod !== "function") return null;
    if (isPuppetClientLoaded(source)) return null;
    try {
      const existing = ROOT[REGISTRATION_KEY];
      if (existing && existing.api && typeof existing.api.hookFunction === "function") {
        return existing.api;
      }
      const list = mods(source);
      if (list.some(entry => entry && entry.name === MOD_IDENTITY.name)) return null;
      const api = source.registerMod(MOD_IDENTITY);
      if (!api || typeof api !== "object" || typeof api.hookFunction !== "function") {
        console.error(PREFIX + " Mod SDK registration did not return a usable API.");
        return null;
      }
      ROOT[REGISTRATION_KEY] = Object.freeze({ api, identity: MOD_IDENTITY });
      return api;
    } catch (error) {
      console.error(PREFIX + " Mod SDK registration failed:", error);
      return null;
    }
  }

  ROOT.EchoPuppetSizeCompatGuard = Object.freeze({
    MOD_IDENTITY,
    PUPPET_CLIENT_MOD_NAME,
    ECHO_MOD_NAME,
    sdk,
    mods,
    isPuppetClientLoaded,
    isPuppetClientRuntimePresent,
    isPuppetClientHookActive,
    isEchoModRegistered,
    hasEchoGroup,
    registerMod
  });
})();
