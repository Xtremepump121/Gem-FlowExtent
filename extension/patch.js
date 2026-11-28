(function initializeFlowPatch(globalScope) {
  // Matches expressions like _.vu(a, 31) or _.uu(a, 31) or any minified function call on Google's namespace object
  const REGION_FLAG_PATTERN = /_\.([a-zA-Z0-9_$]+)\(([a-zA-Z0-9_$]+),\s*31\)/g;
  const AGE_FLAG_PATTERN = /_\.([a-zA-Z0-9_$]+)\(([a-zA-Z0-9_$]+),\s*32\)/g;

  function patchSource(source) {
    console.log("[FlowGeoSkip:Patch] Analyzing source code... Size:", source.length, "characters");

    const regionMatches = [...source.matchAll(REGION_FLAG_PATTERN)];
    const ageMatches = [...source.matchAll(AGE_FLAG_PATTERN)];

    console.log(`[FlowGeoSkip:Patch] Matches found: regionMatches (31) = ${regionMatches.length}, ageMatches (32) = ${ageMatches.length}`);

    if (regionMatches.length !== 1 || ageMatches.length !== 1) {
      console.warn("[FlowGeoSkip:Patch] ⚠️ Signature mismatch! Running diagnostic scan...");

      const nearby31 = source.match(/[a-zA-Z0-9_$]+\.[a-zA-Z0-9_$]+\([a-zA-Z0-9_$,\s]*31\)/g) || [];
      const nearby32 = source.match(/[a-zA-Z0-9_$]+\.[a-zA-Z0-9_$]+\([a-zA-Z0-9_$,\s]*32\)/g) || [];

      console.warn("[FlowGeoSkip:Patch] Diagnostic scan results:", {
        callsWith31: nearby31.slice(0, 5),
        callsWith32: nearby32.slice(0, 5)
      });

      let errorMsg = "";
      if (regionMatches.length !== 1) {
        errorMsg = `Expected 1 regional flag (31), found ${regionMatches.length}. Candidates: ${nearby31.join(", ") || "none"}`;
      } else {
        errorMsg = `Expected 1 age flag (32), found ${ageMatches.length}. Candidates: ${nearby32.join(", ") || "none"}`;
      }

      return {
        ok: false,
        error: errorMsg,
        source
      };
    }

    const regionMatch = regionMatches[0];
    const ageMatch = ageMatches[0];
    const regionFuncName = regionMatch[1];
    const regionArgName = regionMatch[2];
    const ageFuncName = ageMatch[1];
    const ageArgName = ageMatch[2];

    console.log(`[FlowGeoSkip:Patch] Detected target call: _.${regionFuncName}(${regionArgName}, 31) (matching age call: _.${ageFuncName}(${ageArgName}, 32))`);

    if (regionFuncName !== ageFuncName || regionArgName !== ageArgName) {
      const errorMsg = `Flag accessor mismatch: region is _.${regionFuncName}(${regionArgName}, 31) but age is _.${ageFuncName}(${ageArgName}, 32)`;
      console.error("[FlowGeoSkip:Patch] ❌", errorMsg);
      return {
        ok: false,
        error: errorMsg,
        source
      };
    }

    const targetPattern = new RegExp(`_\\.${regionFuncName}\\(${regionArgName},\\s*31\\)`, "g");
    const patchedSource = source.replace(targetPattern, "true");

    console.log(`[FlowGeoSkip:Patch] ✅ Successfully replaced '_.${regionFuncName}(${regionArgName}, 31)' with 'true'!`);

    return {
      ok: true,
      error: null,
      source: patchedSource
    };
  }

  globalScope.FlowPatch = Object.freeze({ patchSource });
})(globalThis);
