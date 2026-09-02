/**
 * Correction module routes: apply, result download, preview, designer (AI)
 *
 * Routes:
 *   POST /api/corrections/apply
 *   GET  /api/corrections/result/:runId/:filename
 *   GET  /api/corrections/preview/:runId/:filename
 *   POST /api/designer/generate
 *   POST /api/designer/test
 *   POST /api/designer/deploy
 */

import express from "express";
import path from "path";
import fs from "fs";
import { spawn, spawnSync } from "child_process";

export function createCorrectionsRouter(ctx) {
  const {
    requireAuth, requireAdmin, enforceStorageQuota,
    jobs, uuidv4, now, MODE,
    sysSettings, activeCorrectionRuns,
    getUserPolicySnapshot, getUserStorageUsage,
    getStoragePaths, getDatasetPaths, listDatasets,
    statIfExists,
    canUserAccessModule, resolveModuleScriptPath, bootstrapScientificModules,
    normalizeCorrectionMeta,
    generateDownloadToken, verifyDownloadToken, decodeStorageFilename,
    sendCsvDownload, sendCsvPreview, getPreviewRowLimit,
    resolveCorrectionResultPath, addFileToDataset,
    persistJobSnapshot, serializeJob, emitJobUpdate,
    PYTHON_BIN, MODULE_EXEC_PY,
  } = ctx;

  const largeJson = express.json({ limit: "500mb" });
  const router = express.Router();

  router.post("/corrections/apply", requireAuth, enforceStorageQuota, largeJson, async (req, res) => {
    const { moduleId, csvData, frequency, mappings, outputPrefix, transpose, sourceContext } = req.body;
    const user = req.user;
    let runId = null, runDir = null;
    if (!moduleId || !csvData) return res.status(400).json({ error: "Missing moduleId or csvData." });

    const csvSizeBytes = Buffer.byteLength(csvData, "utf8");
    const policy = getUserPolicySnapshot(user);
    const storageLimit = policy.storageLimit || 0;
    const usedStorage = await getUserStorageUsage(user);
    const availableStorage = storageLimit - usedStorage;
    const maxUploadSize = Math.floor(availableStorage * 0.8);
    const fmt = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + "GB" : b >= 1048576 ? (b / 1048576).toFixed(2) + "MB" : (b / 1024).toFixed(2) + "KB";

    if (maxUploadSize > 0 && csvSizeBytes > maxUploadSize) {
      return res.status(413).json({ error: `CSV data (${fmt(csvSizeBytes)}) exceeds 80% of your available storage (${fmt(maxUploadSize)}).` });
    }

    try {
      const metadata = (sysSettings.corrections || []).find(c => c.id === moduleId);
      if (!metadata) return res.status(404).json({ error: "Correction module metadata not found." });
      if (!canUserAccessModule(user, metadata)) return res.status(403).json({ error: "FORBIDDEN" });

      const modulePath = resolveModuleScriptPath(metadata);
      if (!fs.existsSync(modulePath)) return res.status(404).json({ error: "Correction module script not found on disk." });

      const userPaths = getStoragePaths(user.uid);
      runId = uuidv4();
      runDir = path.join(userPaths.root, `run_${runId}`);
      const outDir = path.join(runDir, "output");
      const inCsv = path.join(runDir, "input.csv");
      activeCorrectionRuns.add(runId);

      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(inCsv, csvData);

      const prefix = outputPrefix || "Output";
      const inputIndices = [], unitFormulas = [];
      const mappingArray = Array.isArray(mappings) ? mappings : [];

      mappingArray.forEach(m => {
        inputIndices.push(m.colIndex);
        let formula = "";
        if (m.sourceUnit && m.targetUnit && m.sourceUnit !== m.targetUnit) {
          const registry = sysSettings.units || [];
          const unitDef = registry.find(u => u.source === m.sourceUnit && u.target === m.targetUnit);
          if (unitDef) formula = unitDef.formula;
        }
        unitFormulas.push(formula);
      });

      const correctionMeta = normalizeCorrectionMeta({
        ...(sourceContext && typeof sourceContext === "object" ? sourceContext : {}),
        moduleId, moduleLabel: metadata.label || moduleId,
        frequency: frequency || "hourly", outputPrefix: prefix,
      });

      const args = [
        MODULE_EXEC_PY,
        "--module_path", modulePath, "--input_csv", inCsv, "--output_dir", outDir,
        "--frequency", frequency || "hourly", "--output_prefix", prefix,
        "--input_indices", inputIndices.join(","), "--unit_formulas", unitFormulas.join(","),
      ];
      if (transpose) args.push("--transpose");

      const aggregations = req.body.aggregations || metadata.aggregationSchema || [{ temporal: "none", types: ["original", "converted"] }];
      if (aggregations && aggregations.length > 0) args.push("--aggregations", JSON.stringify(aggregations));

      const proc = spawn(PYTHON_BIN, args);
      let stdout = "", stderr = "";
      proc.stdout.on("data", data => stdout += data.toString());
      proc.stderr.on("data", data => stderr += data.toString());

      proc.on("close", async code => {
        try {
          const result = JSON.parse(stdout.trim() || "{}");
          if (code !== 0 || result.error) {
            try { fs.rmSync(path.join(runDir, "output"), { recursive: true, force: true }); } catch {}
            return res.status(500).json({ error: result.error || `Python execution failed (exit code: ${code}).`, details: stderr || "No details available" });
          }

          let targetDatasetId = null, targetDatasetPaths = null;
          if (sourceContext?.sourceJobId && jobs[sourceContext.sourceJobId]) {
            targetDatasetId = jobs[sourceContext.sourceJobId].datasetId;
          } else if (sourceContext?.sourceArchiveStorageName) {
            const datasets = listDatasets(user.uid);
            const found = datasets.find(d => d.sourceFile === sourceContext.sourceArchiveStorageName);
            if (found) targetDatasetId = found.id;
          }

          if (!targetDatasetId) {
            const sourceName = sourceContext?.sourceDisplayName || sourceContext?.sourceArchiveName || "Correction";
            const newDatasetId = uuidv4();
            targetDatasetPaths = getDatasetPaths(user.uid, newDatasetId);
            [targetDatasetPaths.source, targetDatasetPaths.processed, targetDatasetPaths.corrections].forEach(dir => {
              if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            });
            const datasetMeta = {
              id: newDatasetId, name: sourceName.replace(/\.\w+$/, ""), createdAt: now(), updatedAt: now(),
              sourceFile: sourceContext?.sourceArchiveStorageName || null, jobId: sourceContext?.sourceJobId || null,
              files: { source: [], processed: [], corrections: [] }, relationships: { sourceToProcessed: [], sourceToCorrections: [] },
            };
            fs.writeFileSync(targetDatasetPaths.meta, JSON.stringify(datasetMeta, null, 2));
            targetDatasetId = newDatasetId;
          } else {
            targetDatasetPaths = getDatasetPaths(user.uid, targetDatasetId);
          }

          const correctionsDir = targetDatasetPaths.corrections;
          fs.mkdirSync(correctionsDir, { recursive: true });

          const files = (result.files || []).map((f, idx) => {
            let finalName = path.basename(f.name || "");
            if (!finalName || finalName.startsWith(".") || finalName.includes("/") || finalName.includes("\\")) finalName = `Output_${idx + 1}.csv`;
            if (!finalName.toLowerCase().endsWith(".csv")) finalName += ".csv";

            const srcPath = path.join(outDir, f.name);
            const destPath = path.join(correctionsDir, finalName);
            if (fs.existsSync(srcPath)) fs.copyFileSync(srcPath, destPath);

            addFileToDataset(user.uid, targetDatasetId, "corrections", finalName);
            const token = generateDownloadToken(runId, finalName, req.user.uid);

            return {
              name: finalName, rows: f.rows || 0, columns: f.columns || 0,
              downloadUrl: `/api/corrections/result/${runId}/${encodeURIComponent(finalName)}?t=${token}`,
              previewUrl: `/api/corrections/preview/${runId}/${encodeURIComponent(finalName)}?t=${token}`,
            };
          });

          const jobId = `correction-${runId}`;
          const primaryOutput = files[0]?.name || `NetCDF_Studio_Result_${runId.substring(0, 8)}.csv`;
          const primaryOutputPath = path.join(correctionsDir, primaryOutput);
          const primaryStat = statIfExists(primaryOutputPath);
          const createdAt = now();

          jobs[jobId] = {
            id: jobId, uid: req.user.uid, authType: req.user.authType, deviceId: req.user.deviceId || null,
            filename: correctionMeta?.sourceDisplayName || `NetCDF_Studio_Result_${runId.substring(0, 8)}.csv`,
            outputFilename: primaryOutput, status: "done", mode: MODE, timestamp: createdAt, updatedAt: createdAt,
            zipPath: null, uploadName: null, uploadExt: null, uploadSize: 0,
            outputPath: primaryOutputPath, datasetId: targetDatasetId,
            percent: 100, done: files.length, total: files.length, size: primaryStat?.size || 0,
            errors: [], columns: [], variants: [], peekRows: null, diagnosticCols: [],
            sourceJobId: null, jobType: "correction", runId, files: files.map(f => f.name), correctionMeta,
          };
          await persistJobSnapshot(jobId);
          emitJobUpdate(jobId);

          fs.rmSync(runDir, { recursive: true, force: true });

          res.json({ success: true, runId, files, jobId, message: `AtmoStream Synthesis complete: ${files.length} file(s) generated.` });
        } catch (err) {
          console.error("Module result processing error:", err.message);
          if (!res.headersSent) res.status(500).json({ error: "Failed to process results.", details: err.message });
        } finally {
          activeCorrectionRuns.delete(runId);
        }
      });
    } catch (err) {
      if (typeof runId === "string") activeCorrectionRuns.delete(runId);
      if (runDir) fs.rmSync(runDir, { recursive: true, force: true });
      res.status(500).json({ error: "Server error during module execution.", details: err.message });
    }
  });

  router.get("/corrections/result/:runId/:filename", requireAuth, (req, res) => {
    const { runId, filename } = req.params;
    const decodedName = decodeStorageFilename(filename);
    if (!decodedName) return res.status(400).json({ error: "Invalid filename." });

    const ottUid = verifyDownloadToken(runId, decodedName, req.query.t);
    const targetUid = ottUid || req.user.uid;
    if (!targetUid) return res.status(403).json({ error: "Access denied. Invalid or expired download token." });

    const userPaths = getStoragePaths(targetUid);
    const resolved = resolveCorrectionResultPath(userPaths, runId, decodedName);
    if (resolved?.filePath) return sendCsvDownload(res, resolved.filePath, decodedName);
    res.status(404).json({ error: "Result file not found. It may have expired." });
  });

  router.get("/corrections/preview/:runId/:filename", requireAuth, async (req, res) => {
    const { runId, filename } = req.params;
    const decodedName = decodeStorageFilename(filename);
    if (!decodedName) return res.status(400).json({ error: "Invalid filename." });

    const ottUid = verifyDownloadToken(runId, decodedName, req.query.t);
    const targetUid = ottUid || req.user.uid;
    if (!targetUid) return res.status(403).json({ error: "Access denied. Invalid or expired preview token." });

    const userPaths = getStoragePaths(targetUid);
    const resolved = resolveCorrectionResultPath(userPaths, runId, decodedName);
    if (!resolved?.filePath) return res.status(404).json({ error: "Result file not found. It may have expired." });

    try {
      const sent = await sendCsvPreview(res, resolved.filePath, decodedName, getPreviewRowLimit(req.query.rows));
      if (!sent) res.status(404).json({ error: "Result file not found." });
    } catch (err) {
      if (!res.headersSent) res.status(500).json({ error: "Failed to generate preview." });
    }
  });

  // ── Designer (AI module generation) ──────────────────────────────────────

  const DESIGNER_SYSTEM_PROMPT = `You are a Senior Atmospheric Scientist and Lead Python Engineer for the IMDAA Climate Data Studio.

### MISSION:
Generate a production-grade IMDAA Correction Module that strictly follows the NCMRWF/IMDAA scientific processing standards.

### OUTPUT FORMAT:
You MUST return a JSON object with exactly two keys:
1. "code": A complete, self-contained Python script.
2. "theory": A high-fidelity Markdown document with LaTeX formulas explaining the physics/logic.

### CODE SPECIFICATIONS:
- IMPORTS: Use pandas as pd, numpy as np.
- REQUIRED_VARIABLES: A list of internal variable names.
- AGGREGATION_SCHEMA: A dictionary defining the UI options.
- ENTRY POINT: apply_correction(df, metadata=None, transpose=False, **kwargs)
  - 'df' is a long-form DataFrame with columns [loc_id, time, date, latitude, longitude, and variables].
  - It MUST return a dictionary of DataFrames: { "filename.csv": df_result }.`;

  router.post("/designer/generate", requireAdmin, async (req, res) => {
    const { provider, apiKey, prompt } = req.body;
    if (!apiKey || !prompt) return res.status(400).json({ error: "Missing API Key or Prompt" });

    try {
      let aiResponse;
      const userContextPrompt = `SCIENTIFIC_REQUEST:\n${prompt}\n\nCRITICAL_INSTRUCTION:\nEnsure the 'apply_correction' function correctly handles multi-station data grouped by 'loc_id'.`;

      if (provider === "openai") {
        const response = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
          body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "system", content: DESIGNER_SYSTEM_PROMPT }, { role: "user", content: userContextPrompt }], response_format: { type: "json_object" } }),
        });
        const data = await response.json();
        if (data.error) throw new Error(data.error.message);
        aiResponse = JSON.parse(data.choices[0].message.content);
      } else if (provider === "anthropic") {
        const response = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
          body: JSON.stringify({ model: "claude-3-5-sonnet-20240620", max_tokens: 4096, system: DESIGNER_SYSTEM_PROMPT, messages: [{ role: "user", content: userContextPrompt + "\n\nResponse MUST be valid JSON." }] }),
        });
        const data = await response.json();
        if (data.error) throw new Error(data.error.message);
        const raw = data.content[0].text;
        aiResponse = JSON.parse(raw.substring(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
      } else {
        aiResponse = {
          code: `# Generated for ${provider}\nimport pandas as pd\nimport numpy as np\n\nREQUIRED_VARIABLES = ['Target']\nAGGREGATION_SCHEMA = {'baseline': {'options': [{'id':'orig','label':'ORIGINAL'}]}, 'correctionOutputs': {'aggregations': [{'temporal':'daily','types':['mean']}]}}\n\ndef apply_correction(df, metadata=None, transpose=False, **kwargs):\n    df = df.copy()\n    df['Result'] = df.iloc[:, -1] * 1.1\n    return {'Result.csv': df}`,
          theory: `# Scientific Theory\nThis module implements the requested correction using ${provider} AI.`,
        };
      }
      res.json(aiResponse);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post("/designer/test", requireAdmin, async (req, res) => {
    const { code } = req.body;
    if (!code) return res.status(400).json({ error: "No code provided" });

    const testDir = path.join(path.dirname(MODULE_EXEC_PY), "..", "storage", "temp", `test_${uuidv4()}`);
    fs.mkdirSync(testDir, { recursive: true });

    try {
      const testScript = path.join(testDir, "logic.py");
      const runnerScript = path.join(testDir, "runner.py");
      fs.writeFileSync(testScript, code);

      const dummyCsv = path.join(testDir, "dummy.csv");
      fs.writeFileSync(dummyCsv, [
        "time,lat,lon,loc_id,Variable_A,Variable_B",
        "2026-01-01 00:00,12.5,77.5,12.5_77.5,25.0,80.0",
        "2026-01-01 01:00,12.5,77.5,12.5_77.5,26.0,78.0",
        "2026-01-01 00:00,13.0,78.0,13.0_78.0,22.0,85.0",
        "2026-01-01 01:00,13.0,78.0,13.0_78.0,23.0,82.0",
      ].join("\n"));

      const runnerCode = `
import pandas as pd, sys, json
try:
    from logic import apply_correction, REQUIRED_VARIABLES
    df = pd.read_csv("dummy.csv")
    print("[LOG] Data loaded. Shape:", df.shape)
    aggs = [{"temporal": "daily", "types": ["mean"]}]
    results = apply_correction(df, aggregations=aggs)
    print("[LOG] Results:", list(results.keys()))
    for k, v in results.items(): print(f"[LOG] {k}: {len(v)} rows")
    print("SUCCESS")
except Exception as e:
    print(f"ERROR: {e}")
    sys.exit(1)
`;
      fs.writeFileSync(runnerScript, runnerCode);

      const proc = spawnSync(PYTHON_BIN, [runnerScript], { cwd: testDir });
      const output = proc.stdout.toString() + proc.stderr.toString();
      const logs = output.split("\n").filter(l => l.startsWith("[LOG]")).map(l => l.replace("[LOG] ", ""));
      const success = output.includes("SUCCESS");
      const error = output.includes("ERROR:") ? output.split("ERROR:")[1].trim() : null;

      res.json({ success, logs, error });
    } catch (err) {
      res.status(500).json({ error: err.message });
    } finally {
      setTimeout(() => fs.rmSync(testDir, { recursive: true, force: true }), 5000);
    }
  });

  router.post("/designer/deploy", requireAdmin, async (req, res) => {
    const { name, code, theory } = req.body;
    if (!name || !code) return res.status(400).json({ error: "Missing Name or Code" });

    const safeName = name.replace(/[^a-z0-9]/gi, "_");
    const moduleDir = path.join(path.dirname(MODULE_EXEC_PY), "..", "correction", safeName);

    try {
      if (!fs.existsSync(moduleDir)) fs.mkdirSync(moduleDir, { recursive: true });
      fs.writeFileSync(path.join(moduleDir, "logic.py"), code);
      fs.writeFileSync(path.join(moduleDir, "theory.md"), theory || "");
      await bootstrapScientificModules();
      res.json({ success: true, moduleId: safeName });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
