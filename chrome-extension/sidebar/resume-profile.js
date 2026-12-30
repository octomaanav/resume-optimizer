/**
 * Shared helpers for resolving the active primary résumé (uploaded Word/PDF vs
 * built LaTeX) across both the extension service worker and the sidebar.
 */
const TailrResumeProfile = (() => {
  function primaryResume(resumes, primaryResumeId = "") {
    const list = Array.isArray(resumes) ? resumes : [];
    return list.find((r) => r.id === primaryResumeId) ||
      [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] ||
      null;
  }

  function mergeEntryRecord(base, patch) {
    if (!patch) return base;
    const out = { ...base };
    for (const k of Object.keys(patch)) {
      if (patch[k] !== undefined) out[k] = patch[k];
    }
    return out;
  }

  function applyProfileOverrides(base, overrides) {
    if (!base || !overrides) return base;
    const h = overrides.profileHeader || {};
    const next = { ...base };
    for (const k of ["name", "email", "phone", "location", "summary", "achievements", "skills", "skillCategories"]) {
      if (h[k] !== undefined) next[k] = h[k];
    }
    return {
      ...next,
      experience: (base.experience || []).map((e) => mergeEntryRecord(e, overrides.experience?.[e.id])),
      projects: (base.projects || []).map((p) => mergeEntryRecord(p, overrides.projects?.[p.id])),
      education: (base.education || []).map((ed) => mergeEntryRecord(ed, overrides.education?.[ed.id])),
    };
  }

  /**
   * Resolves the effective profile for `doc`:
   * - Active uploaded PDF with extracted entries: uses that PDF's own entries
   *   (with blank contact fields falling back to globalProfile).
   * - Built LaTeX résumé: applies its overrides and (when strict subset is enabled)
   *   filters to the chosen entries.
   */
  function effectiveProfileForResume(globalProfile, doc) {
    const baseGlobal = globalProfile || {};
    if (!doc) return baseGlobal;
    const upload = doc.uploadedPdf && doc.uploadedPdf.active !== false ? doc.uploadedPdf : null;
    if (upload) {
      const ext = upload.extractedProfile;
      const hasExt = Boolean(
        ext && ((ext.experience || []).length || (ext.projects || []).length || (ext.education || []).length || (ext.skillCategories || []).length || (ext.skills || []).length),
      );
      if (hasExt || upload.editedManually) {
        const base = {
          ...ext,
          name: ext?.name || baseGlobal.name || "",
          email: ext?.email || baseGlobal.email || "",
          phone: ext?.phone || baseGlobal.phone || "",
          location: ext?.location || baseGlobal.location || "",
          links: (ext?.links || []).length ? ext.links : (baseGlobal.links || []),
        };
        return applyProfileOverrides(base, doc.overrides);
      }
      if (upload.wording) {
        return applyProfileOverrides(applyProfileOverrides(baseGlobal, upload.wording), doc.overrides);
      }
      return baseGlobal;
    }
    let merged = applyProfileOverrides(baseGlobal, doc.overrides);
    if (doc.subsetEnabled) {
      const expIds = doc.defaults?.experienceIds || [];
      const projIds = doc.defaults?.projectIds || [];
      if (expIds.length || projIds.length) {
        const expSet = new Set(expIds);
        const projSet = new Set(projIds);
        const pick = (items, ids, set) => {
          if (!doc.manualOrder) return items.filter((item) => set.has(item.id));
          const byId = new Map(items.map((item) => [item.id, item]));
          return ids.map((id) => byId.get(id)).filter(Boolean);
        };
        merged = {
          ...merged,
          experience: expIds.length ? pick(merged.experience || [], expIds, expSet) : [],
          projects: projIds.length ? pick(merged.projects || [], projIds, projSet) : [],
        };
      }
    }
    return merged;
  }

  return { primaryResume, applyProfileOverrides, effectiveProfileForResume };
})();

globalThis.TailrResumeProfile ??= TailrResumeProfile;
