/**
 * Storage Migration Script
 * ========================
 * Migrates from flat structure to dataset-based hierarchy
 *
 * BEFORE:
 *   users/<UID>/uploads/<file>
 *   users/<UID>/outputs/<file>
 *   users/<UID>/corrected/<file>
 *
 * AFTER:
 *   users/<UID>/datasets/<dataset-id>/
 *       meta.json           - relationships & metadata
 *       source/             - original uploads
 *       processed/          - converted outputs
 *       corrections/        - correction module outputs
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { v4 as uuidv4 } from "uuid";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STORAGE_ROOT = process.env.STORAGE_ROOT || path.join(__dirname, "storage");

function getUserDirs() {
  const usersPath = path.join(STORAGE_ROOT, "users");
  if (!fs.existsSync(usersPath)) return [];
  return fs.readdirSync(usersPath).filter(d => {
    try {
      return fs.statSync(path.join(usersPath, d)).isDirectory();
    } catch {
      return false;
    }
  });
}

function getFilesInDir(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => {
    try {
      return fs.statSync(path.join(dir, f)).isFile();
    } catch {
      return false;
    }
  });
}

function migrateUser(userId) {
  const userRoot = path.join(STORAGE_ROOT, "users", userId);
  const uploadsDir = path.join(userRoot, "uploads");
  const outputsDir = path.join(userRoot, "outputs");
  const correctedDir = path.join(userRoot, "corrected");
  const datasetsDir = path.join(userRoot, "datasets");

  const uploadFiles = getFilesInDir(uploadsDir);
  const outputFiles = getFilesInDir(outputsDir);
  const correctedFiles = getFilesInDir(correctedDir);

  console.log(`\n📁 Processing user: ${userId}`);
  console.log(`   Uploads: ${uploadFiles.length}`);
  console.log(`   Outputs: ${outputFiles.length}`);
  console.log(`   Corrected: ${correctedFiles.length}`);

  if (uploadFiles.length === 0 && outputFiles.length === 0 && correctedFiles.length === 0) {
    console.log("   ⏭️  No files to migrate");
    return 0;
  }

  // Create datasets directory
  if (!fs.existsSync(datasetsDir)) {
    fs.mkdirSync(datasetsDir, { recursive: true });
  }

  let migratedCount = 0;

  // Strategy 1: Group by timestamp (upload files have timestamps in name)
  // Match uploads -> outputs -> corrections by filename patterns
  const uploadGroups = new Map();

  // Process uploads - extract base name and timestamp
  for (const upload of uploadFiles) {
    const match = upload.match(/^(\d+)-(.+)$/);
    if (match) {
      const timestamp = match[1];
      const baseName = match[2].replace(/\.(zip|nc|csv)$/i, "");
      const key = `${timestamp}-${baseName}`;
      if (!uploadGroups.has(key)) {
        uploadGroups.set(key, {
          upload: upload,
          outputs: [],
          corrections: [],
          timestamp: parseInt(timestamp),
          baseName
        });
      }
    }
  }

  // Match outputs to uploads by filename pattern
  for (const output of outputFiles) {
    // Try to match against upload base names
    for (const [key, group] of uploadGroups) {
      if (output.includes(group.baseName) || group.baseName.includes(output.replace(/\.(csv|nc)$/i, ""))) {
        group.outputs.push(output);
        break;
      }
    }
  }

  // Match corrections to uploads
  for (const corrected of correctedFiles) {
    for (const [key, group] of uploadGroups) {
      if (corrected.includes(group.baseName) || group.baseName.includes(corrected.replace(/\.csv$/i, ""))) {
        group.corrections.push(corrected);
        break;
      }
    }
  }

  // Handle files that don't match any group (orphan files)
  const usedUploads = new Set(Array.from(uploadGroups.values()).map(g => g.upload));
  const usedOutputs = new Set();
  const usedCorrections = new Set();

  for (const [key, group] of uploadGroups) {
    group.outputs.forEach(o => usedOutputs.add(o));
    group.corrections.forEach(c => usedCorrections.add(c));

    // Create dataset
    const datasetId = uuidv4();
    const datasetDir = path.join(datasetsDir, datasetId);
    const sourceDir = path.join(datasetDir, "source");
    const processedDir = path.join(datasetDir, "processed");
    const correctionsDir = path.join(datasetDir, "corrections");

    [sourceDir, processedDir, correctionsDir].forEach(d => {
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
    });

    // Move files
    const sourcePath = path.join(uploadsDir, group.upload);
    const destSourcePath = path.join(sourceDir, group.upload);
    if (fs.existsSync(sourcePath)) {
      fs.renameSync(sourcePath, destSourcePath);
    }

    for (const outFile of group.outputs) {
      const src = path.join(outputsDir, outFile);
      const dst = path.join(processedDir, outFile);
      if (fs.existsSync(src)) fs.renameSync(src, dst);
    }

    for (const corrFile of group.corrections) {
      const src = path.join(correctedDir, corrFile);
      const dst = path.join(correctionsDir, corrFile);
      if (fs.existsSync(src)) fs.renameSync(src, dst);
    }

    // Create meta.json
    const meta = {
      id: datasetId,
      name: group.baseName,
      createdAt: group.timestamp,
      updatedAt: Date.now(),
      sourceFile: group.upload,
      files: {
        source: [group.upload],
        processed: group.outputs,
        corrections: group.corrections
      },
      relationships: {
        sourceToProcessed: group.outputs.map(o => ({
          source: group.upload,
          output: o,
          type: "conversion"
        })),
        sourceToCorrections: group.corrections.map(c => ({
          source: group.upload,
          correction: c,
          type: "correction"
        }))
      }
    };

    fs.writeFileSync(
      path.join(datasetDir, "meta.json"),
      JSON.stringify(meta, null, 2)
    );

    console.log(`   ✅ Created dataset: ${datasetId} (${group.baseName})`);
    migratedCount++;
  }

  // Handle orphans - create single-file datasets
  const orphanUploads = uploadFiles.filter(f => !usedUploads.has(f));
  const orphanOutputs = outputFiles.filter(f => !usedOutputs.has(f));
  const orphanCorrections = correctedFiles.filter(f => !usedCorrections.has(f));

  // Move orphan uploads
  for (const upload of orphanUploads) {
    const datasetId = uuidv4();
    const datasetDir = path.join(datasetsDir, datasetId);
    const sourceDir = path.join(datasetDir, "source");

    if (!fs.existsSync(sourceDir)) fs.mkdirSync(sourceDir, { recursive: true });

    const src = path.join(uploadsDir, upload);
    const dst = path.join(sourceDir, upload);
    if (fs.existsSync(src)) fs.renameSync(src, dst);

    const meta = {
      id: datasetId,
      name: upload.replace(/\.\w+$/, ""),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      sourceFile: upload,
      files: { source: [upload], processed: [], corrections: [] },
      relationships: { sourceToProcessed: [], sourceToCorrections: [] }
    };

    fs.writeFileSync(path.join(datasetDir, "meta.json"), JSON.stringify(meta, null, 2));
    console.log(`   ✅ Orphan upload: ${datasetId}`);
    migratedCount++;
  }

  // Move orphan outputs (without source)
  for (const output of orphanOutputs) {
    const datasetId = uuidv4();
    const datasetDir = path.join(datasetsDir, datasetId);
    const processedDir = path.join(datasetDir, "processed");

    if (!fs.existsSync(processedDir)) fs.mkdirSync(processedDir, { recursive: true });

    const src = path.join(outputsDir, output);
    const dst = path.join(processedDir, output);
    if (fs.existsSync(src)) fs.renameSync(src, dst);

    const meta = {
      id: datasetId,
      name: output.replace(/\.\w+$/, ""),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      sourceFile: null,
      files: { source: [], processed: [output], corrections: [] },
      relationships: { sourceToProcessed: [], sourceToCorrections: [] }
    };

    fs.writeFileSync(path.join(datasetDir, "meta.json"), JSON.stringify(meta, null, 2));
    console.log(`   ✅ Orphan output: ${datasetId}`);
    migratedCount++;
  }

  return migratedCount;
}

function runMigration() {
  console.log("🚀 Starting Storage Migration");
  console.log("==============================");
  console.log(`Storage Root: ${STORAGE_ROOT}`);

  const users = getUserDirs();
  console.log(`Found ${users.length} user directories`);

  let totalMigrated = 0;

  for (const userId of users) {
    try {
      totalMigrated += migrateUser(userId);
    } catch (err) {
      console.error(`❌ Error migrating user ${userId}:`, err.message);
    }
  }

  console.log(`\n✅ Migration complete! Created ${totalMigrated} datasets.`);
}

// Run if executed directly
runMigration();