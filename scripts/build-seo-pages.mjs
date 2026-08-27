/**
 * Generates the SEO landing cluster under frontend/landing/seo/.
 *
 * These are NOT doorway pages. Google penalises near-duplicate pages that exist
 * only to catch a keyword, so each one carries content specific to its dataset:
 * its real resolution, extent, variables and update cadence, plus an FAQ that
 * only makes sense for that dataset.
 *
 * Regenerate with:  node scripts/build-seo-pages.mjs
 *
 * Rebuilding from one template is what keeps the shared shell (nav, theme
 * bootstrap, canonical/OG tags) identical across pages — hand-maintaining five
 * copies of a <head> is how canonical tags drift and duplicate content starts.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "..", "frontend", "landing", "seo");
const ORIGIN = "https://mynetcdf.soumalya.in";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Every claim below must be true today, or marked as upcoming. */
const PAGES = [
  {
    slug: "netcdf-to-csv",
    title: "NetCDF to CSV Converter — Free Online | NetCDF Studio",
    h1: "Convert NetCDF to CSV",
    description:
      "Convert NetCDF (.nc) climate files to CSV online, free. Every grid cell and time step becomes a row, ready for Excel, QGIS, Python and R. No code, no installation.",
    keywords: "netcdf to csv, convert netcdf to csv, nc to csv, netcdf converter, netcdf to excel, open netcdf file",
    intro:
      "NetCDF is the standard format for gridded climate and weather data, and almost nothing outside scientific Python can open it. NetCDF Studio turns a NetCDF archive into a flat CSV: one row per location per time step, one column per variable.",
    facts: [
      ["Input", "ZIP of <code>.nc</code> files named <code>&lt;variable&gt;_&lt;YYYYMMDD&gt;.nc</code>"],
      ["Output", "Wide CSV — <code>time, lat, lon</code> plus one column per variable"],
      ["Coordinates", "Handles <code>lat/latitude</code>, <code>lon/longitude</code>, <code>time/valid_time</code>"],
      ["Grids", "Regular lat/lon grids, ascending or descending latitude"],
      ["Longitude", "Both −180…180 and 0…360 conventions"],
    ],
    faq: [
      ["How do I convert a .nc file to CSV?",
       "Upload a ZIP of your NetCDF files, pick the variables you want, and click Process. NetCDF Studio writes a CSV where every row is one time step at one grid cell, with your selected variables as columns."],
      ["Can I open NetCDF in Excel?",
       "Not directly — Excel cannot read NetCDF. Converting to CSV first is the usual route, and CSV opens natively in Excel, Google Sheets, QGIS, ArcGIS, pandas and R."],
      ["Does converting NetCDF to CSV lose precision?",
       "No. Values are written as they are stored in the file. Unit conversions are only applied if you explicitly enable a correction module."],
    ],
  },
  {
    slug: "imdaa-to-csv",
    title: "IMDAA to CSV Converter — Free Online | NetCDF Studio",
    h1: "Convert IMDAA reanalysis to CSV",
    description:
      "Convert IMDAA NetCDF reanalysis to CSV free online. Built for researchers using NCMRWF's Indian Monsoon Data Assimilation and Analysis dataset. No code required.",
    keywords: "imdaa to csv, imdaa converter, imdaa netcdf to csv, imdaa reanalysis data, ncmrwf imdaa, imdaa data download",
    intro:
      "IMDAA (Indian Monsoon Data Assimilation and Analysis) is NCMRWF's high-resolution regional reanalysis for the Indian subcontinent. It ships as NetCDF, which is why most researchers hit a wall before any analysis starts. This is the flow NetCDF Studio was originally built for.",
    facts: [
      ["Producer", "NCMRWF (National Centre for Medium Range Weather Forecasting)"],
      ["Resolution", "12 km regional reanalysis"],
      ["Coverage", "Indian subcontinent and surrounding region"],
      ["Typical use", "Monsoon studies, drought analysis, crop modelling, hydrology"],
      ["File layout", "<code>&lt;variable&gt;_&lt;YYYYMMDD&gt;.nc</code>, one file per variable per day"],
    ],
    faq: [
      ["What is IMDAA data?",
       "IMDAA is a high-resolution regional reanalysis produced by NCMRWF, covering the Indian subcontinent. It combines observations with a numerical weather model to give a continuous gridded record of past atmospheric conditions."],
      ["How do I convert IMDAA files to CSV?",
       "Upload your IMDAA archive as a ZIP of NetCDF files, select the variables and any correction modules you need, and click Process. Every grid cell and time step becomes a CSV row."],
      ["Can I extract IMDAA data for one district or state?",
       "Yes. Draw a bounding box, list specific coordinates, or upload a Shapefile or GeoJSON boundary, and only cells inside that region are written."],
    ],
  },
  {
    slug: "era5-to-csv",
    title: "ERA5 to CSV — Download and Convert Online | NetCDF Studio",
    h1: "Download ERA5 and convert to CSV",
    description:
      "Download ERA5 reanalysis from the Copernicus Climate Data Store and get it back as CSV. Pick variables, a date range and a region — no cdsapi scripting required.",
    keywords: "era5 to csv, era5 download, era5 reanalysis csv, copernicus era5, cdsapi alternative, era5 data extraction",
    intro:
      "ERA5 is ECMWF's global reanalysis, distributed through the Copernicus Climate Data Store. Getting data out normally means writing a <code>cdsapi</code> script, waiting in a queue, then converting NetCDF yourself. NetCDF Studio does all three: you choose variables, dates and a region, and receive a CSV.",
    facts: [
      ["Producer", "ECMWF, via the Copernicus Climate Data Store"],
      ["Resolution", "0.25° global (~31 km)"],
      ["Coverage", "Global, 1940 to roughly five days before present"],
      ["Levels", "Single-level and pressure-level variables"],
      ["Credentials", "Bring your own free Copernicus token — stored encrypted, never shared"],
    ],
    faq: [
      ["Do I need a Copernicus account?",
       "Yes. ERA5 is distributed by Copernicus and requires your own free personal access token. You add it once in Settings; it is encrypted at rest and is never written to logs or returned by the API."],
      ["How long does an ERA5 request take?",
       "Most of the wait is queue time inside the Copernicus CDS, which is outside our control and can run to tens of minutes for large requests. The job reports which stage it is in rather than showing a progress bar that cannot be accurate."],
      ["Can I request only part of the globe?",
       "Yes, and you should — a bounding box is passed to Copernicus with the request, so only the region you asked for is ever downloaded. That makes the job dramatically faster and smaller."],
    ],
    attribution: true,
  },
  {
    slug: "cmip6-to-csv",
    title: "CMIP6 to CSV — Climate Projections | NetCDF Studio",
    h1: "CMIP6 climate projections to CSV",
    description:
      "CMIP6 future climate projection support for NetCDF Studio is in development. Convert IMDAA and ERA5 to CSV today, with CMIP6 scenario downloads planned.",
    keywords: "cmip6 to csv, cmip6 data download, climate projections csv, ssp scenarios, esgf download",
    intro:
      "CMIP6 is the sixth Coupled Model Intercomparison Project — the multi-model archive behind IPCC projections, spanning dozens of models and several SSP scenarios.",
    upcoming:
      "CMIP6 download is not available yet. It is genuinely harder than ERA5: ESGF federates across nodes that go offline independently, each model uses its own grid, and three different calendars are in circulation (360-day, no-leap and standard). Shipping it half-working would produce plausible-looking numbers that are quietly wrong, so it is being built as its own phase.",
    facts: [
      ["Status", "In development — not yet available"],
      ["Available today", "IMDAA archive upload and ERA5 download"],
      ["Planned source", "ESGF federation"],
      ["Known challenges", "Per-model grids, three calendar systems, node outages"],
    ],
    faq: [
      ["Can I download CMIP6 data here yet?",
       "Not yet. IMDAA and ERA5 are available today. CMIP6 is in development and this page will be updated when it ships."],
      ["Why is CMIP6 harder than ERA5?",
       "ERA5 comes from one API with one grid and one calendar. CMIP6 spans many models, each with its own grid and one of three different calendars, distributed across federated ESGF nodes that go offline independently."],
    ],
  },
];

const shell = (page) => {
  const url = `${ORIGIN}/${page.slug}`;
  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: page.faq.map(([q, a]) => ({
      "@type": "Question",
      name: q,
      acceptedAnswer: { "@type": "Answer", text: a },
    })),
  };
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "NetCDF Studio", item: ORIGIN },
      { "@type": "ListItem", position: 2, name: page.h1, item: url },
    ],
  };

  return `<!DOCTYPE html>
<html lang="en">

<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(page.title)}</title>
  <meta name="description" content="${esc(page.description)}">
  <meta name="keywords" content="${esc(page.keywords)}">
  <link rel="canonical" href="${url}">
  <meta name="application-name" content="NetCDF Studio">

  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <script>
    (() => {
      try {
        const savedTheme = localStorage.getItem("atmonexus_theme");
        document.documentElement.dataset.theme = savedTheme === "dark" ? "dark" : "light";
      } catch (_err) {
        document.documentElement.dataset.theme = "light";
      }
    })();
  </script>
  <link rel="icon" type="image/svg+xml" href="/icons/netcdf-studio-mark.svg">
  <link rel="stylesheet" href="/shared/fa/all.min.css">
  <link rel="stylesheet" href="/shared/css/style.css?v=20260820-01">
  <meta name="theme-color" content="#f6f3ec">

  <meta property="og:site_name" content="NetCDF Studio">
  <meta property="og:type" content="article">
  <meta property="og:url" content="${url}">
  <meta property="og:title" content="${esc(page.title)}">
  <meta property="og:description" content="${esc(page.description)}">
  <meta property="og:image" content="${ORIGIN}/icons/netcdf-studio-social.svg">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(page.title)}">
  <meta name="twitter:description" content="${esc(page.description)}">

  <script type="application/ld+json">
${JSON.stringify(faqLd, null, 2)}
  </script>
  <script type="application/ld+json">
${JSON.stringify(breadcrumbLd, null, 2)}
  </script>
</head>

<body>
  <header class="public-header">
    <div class="public-header-inner">
      <div class="nav-brand">
        <a href="/" style="display:flex; align-items:center; gap:10px; text-decoration:none; color:inherit;">
          <img src="/icons/netcdf-studio-mark.svg" alt="" width="28" height="28">
          <div class="nav-brand-copy">
            <span class="nav-brand-title">NetCDF Studio</span>
            <span class="nav-brand-sub">NetCDF → CSV</span>
          </div>
        </a>
      </div>
      <nav class="public-nav-links">
        <a href="/netcdf-to-csv">NetCDF</a>
        <a href="/imdaa-to-csv">IMDAA</a>
        <a href="/era5-to-csv">ERA5</a>
        <a href="/cmip6-to-csv">CMIP6</a>
        <a href="/#faq">FAQ</a>
      </nav>
      <div class="public-nav-actions">
        <a href="/signup?plan=FREE" class="btn btn-primary">Get Started Free</a>
      </div>
    </div>
  </header>

  <main class="public-shell" style="max-width: 900px; margin: 0 auto; padding: 40px 20px;">
    <nav aria-label="Breadcrumb" style="font-size:0.7rem; color:var(--fg-dark); margin-bottom:18px;">
      <a href="/" style="color:inherit;">Home</a> / <span>${esc(page.h1)}</span>
    </nav>

    <h1 style="font-size:1.9rem; margin-bottom:14px;">${esc(page.h1)}</h1>
    <p style="color:var(--fg-dim); line-height:1.8; margin-bottom:24px;">${page.intro}</p>
${page.upcoming ? `
    <div style="border:1px solid var(--border); border-left:3px solid var(--fg-dark); padding:14px 16px; margin-bottom:26px;">
      <strong style="display:block; margin-bottom:6px; font-size:0.75rem; letter-spacing:1px; text-transform:uppercase;">Not available yet</strong>
      <p style="margin:0; color:var(--fg-dim); font-size:0.8rem; line-height:1.7;">${page.upcoming}</p>
    </div>` : ""}

    <h2 style="font-size:1.1rem; margin:28px 0 12px;">At a glance</h2>
    <div class="table-wrap">
      <table class="data-table">
        <tbody>
${page.facts.map(([k, v]) => `          <tr><td style="width:190px;"><strong>${esc(k)}</strong></td><td>${v}</td></tr>`).join("\n")}
        </tbody>
      </table>
    </div>

    <h2 style="font-size:1.1rem; margin:32px 0 12px;">Questions</h2>
${page.faq.map(([q, a]) => `    <details style="border-bottom:1px solid var(--border); padding:12px 0;">
      <summary style="cursor:pointer; font-weight:600;">${esc(q)}</summary>
      <p style="color:var(--fg-dim); line-height:1.8; margin-top:10px;">${esc(a)}</p>
    </details>`).join("\n")}

    <div style="margin-top:36px; padding-top:24px; border-top:1px solid var(--border);">
      <a href="/signup?plan=FREE" class="btn btn-primary">Get started free</a>
      <p style="font-size:0.7rem; color:var(--fg-dark); margin-top:12px;">
        Free tier: 1.5 GB storage, all correction modules, no credit card.
      </p>
    </div>
${page.attribution ? `
    <p style="font-size:0.65rem; color:var(--fg-dark); margin-top:28px; line-height:1.7;">
      Generated using Copernicus Climate Change Service information. Neither the European
      Commission nor ECMWF is responsible for any use of the Copernicus information or data
      this service contains.
    </p>` : ""}
  </main>
</body>

</html>
`;
};

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const page of PAGES) {
  const file = path.join(OUT_DIR, `${page.slug}.html`);
  fs.writeFileSync(file, shell(page));
  console.log(`  wrote ${path.relative(process.cwd(), file)}`);
}
console.log(`\n${PAGES.length} pages generated.`);
