
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Mock setup for standalone bootstrap
const ROOT = "/Users/soumalya/Documents/GitHub/imdaa-converter";
const SETTINGS_FILE = path.join(ROOT, "app/storage/settings/settings.json");
const PYTHON_BIN = "python3";
const INSPECT_MODULE_PY = path.join(ROOT, "python/inspect_module.py");

let sysSettings = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf-8"));

function bootstrapScientificModules(creatorUid = "system-admin") {
  try {
    const correctionRoot = path.join(ROOT, "correction");
    if (!fs.existsSync(correctionRoot)) {
      console.warn("⚠️  Scientific correction directory not found at:", correctionRoot);
      return;
    }

    const pipelines = fs.readdirSync(correctionRoot).filter(f => {
      try { return fs.statSync(path.join(correctionRoot, f)).isDirectory(); } catch { return false; }
    });

    const activeIds = new Set();
    let addedCount = 0;
    for (const pipeline of pipelines) {
      const pPath = path.join(correctionRoot, pipeline);
      const files = fs.readdirSync(pPath);
      const pyFile = files.find(f => f.endsWith(".py"));
      const mdFile = files.find(f => f.endsWith(".md"));

      if (pyFile) {
        const pyPath = path.join(pPath, pyFile);
        const moduleId = pipeline.toLowerCase().replace(/_pipeline$/, "");
        activeIds.add(moduleId);

        const moduleLabel = pipeline.replace(/_/g, " ").replace(/\sPipeline$/i, "");

        let schema = null;
        let reqVars = ["Target Variable"];
        try {
            const inspect = spawnSync(PYTHON_BIN, [INSPECT_MODULE_PY, "--module_path", pyPath]);
            if (inspect.status === 0) {
                const out = JSON.parse(inspect.stdout.toString());
                schema = out.aggregationSchema;
                reqVars = out.requiredVariables;
            }
        } catch (e) { console.error(`Failed to inspect ${pyFile}:`, e.message); }

        const existingIdx = sysSettings.corrections.findIndex(c => c.id === moduleId);
        const moduleData = {
          id: moduleId,
          label: moduleLabel,
          ownerUid: creatorUid,
          isShared: true,
          script: { name: pyFile, internalName: path.join(pipeline, pyFile) },
          theory: mdFile ? { name: mdFile, internalName: path.join(pipeline, mdFile) } : null,
          hasScript: true,
          hasTheory: !!mdFile,
          timestamp: Date.now(),
          requiredVariables: reqVars,
          aggregationSchema: schema
        };

        if (existingIdx === -1) {
          sysSettings.corrections.push(moduleData);
          addedCount++;
        } else {
          sysSettings.corrections[existingIdx] = { ...sysSettings.corrections[existingIdx], ...moduleData };
        }
      }
    }

    const originalCount = sysSettings.corrections.length;
    sysSettings.corrections = sysSettings.corrections.filter(c => activeIds.has(c.id));
    
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(sysSettings, null, 2));
    console.log(`Bootstrap done. Added: ${addedCount}. Pruned: ${originalCount - sysSettings.corrections.length}. Total: ${sysSettings.corrections.length}`);
  } catch (err) {
    console.error("Bootstrap failed:", err.message);
  }
}

bootstrapScientificModules();
