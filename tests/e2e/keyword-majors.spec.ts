import { test, expect } from "@playwright/test";
import {
  extractJdKeywordsDeterministic as extract,
  matchJdKeywords,
} from "../../app/lib/jd-keyword-extract";
import { findConcept, KEYWORD_CONCEPTS } from "../../app/lib/jd-keyword-concepts";
import { MAJOR_SPECIAL } from "../../app/lib/jd-keyword-majors";
import { guardResumeBulletFacts } from "../../app/lib/resume-fact-guard";
import { ProfileSchema } from "../../app/lib/profile-model";

test("all keyword concepts have unique labels, unique aliases, and wired special rules", () => {
  const seenLabels = new Set<string>();
  const seenAliases = new Set<string>();

  for (const concept of KEYWORD_CONCEPTS) {
    const labelKey = concept.label.toLowerCase();
    expect(seenLabels.has(labelKey), `Duplicate label: ${concept.label}`).toBe(false);
    seenLabels.add(labelKey);

    for (const alias of concept.aliases) {
      expect(seenAliases.has(alias), `Duplicate alias "${alias}" on ${concept.label}`).toBe(false);
      seenAliases.add(alias);
    }
  }

  for (const specialKey of Object.keys(MAJOR_SPECIAL)) {
    expect(seenAliases.has(specialKey), `Unused MAJOR_SPECIAL key: ${specialKey}`).toBe(true);
  }
});

test("extracts mechanical and aerospace engineering keywords and aliases", () => {
  const jd = [
    "Senior Mechanical & Aerospace Engineer",
    "Requirements:",
    "- 4+ years designing assemblies in Dassault Systemes SolidWorks, AutoCAD, and PTC Creo.",
    "- Structural and thermal analysis using FEA, ANSYS Fluent (CFD), Abaqus, and Nastran.",
    "- Experience with GD&T per ASME Y14.5, DFMEA, FMEA, CMM inspection, and CNC machining.",
    "- Background in thermodynamics, heat transfer, injection molding, AGI STK, and MBSE.",
  ].join("\n");

  const kws = extract(jd);
  for (const expected of [
    "SolidWorks",
    "AutoCAD",
    "PTC Creo",
    "FEA",
    "ANSYS Fluent",
    "CFD",
    "Abaqus",
    "Nastran",
    "GD&T",
    "ASME Y14.5",
    "DFMEA",
    "FMEA",
    "CMM",
    "CNC machining",
    "Thermodynamics",
    "Heat transfer",
    "Injection molding",
    "AGI STK",
    "MBSE",
  ]) {
    expect(kws, `Expected "${expected}" in extracted keywords`).toContain(expected);
  }
});

test("extracts electrical, power, and controls engineering keywords", () => {
  const jd = [
    "Electrical & Controls Engineer",
    "Qualifications:",
    "- High-speed PCB layout and schematic capture in Altium Designer, OrCAD, or KiCad.",
    "- Circuit simulation in LTspice / SPICE and RF design in HFSS; debug with oscilloscopes.",
    "- Embedded FPGA/RTL in VHDL and Verilog using Xilinx Vivado.",
    "- Power electronics, battery management system (BMS), ETAP load flow, PLC ladder logic, SCADA, HMI.",
    "- Board bring-up over I2C, SPI, UART, and EMI/EMC compliance testing.",
  ].join("\n");

  const kws = extract(jd);
  for (const expected of [
    "PCB layout",
    "Schematic capture",
    "Altium Designer",
    "OrCAD",
    "KiCad",
    "SPICE",
    "HFSS",
    "Oscilloscopes",
    "FPGA",
    "VHDL",
    "Verilog",
    "Vivado",
    "Battery management system",
    "ETAP",
    "PLC",
    "Ladder logic",
    "SCADA",
    "HMI",
    "I2C",
    "SPI",
    "UART",
    "EMC",
  ]) {
    expect(kws, `Expected "${expected}" in extracted keywords`).toContain(expected);
  }
});

test("extracts civil, chemical, biomedical, industrial, and science keywords", () => {
  const civilChem = [
    "Process & Structural Project Engineer",
    "Tools: Autodesk Revit, AutoCAD Civil 3D, ArcGIS, HEC-RAS, Primavera P6, LEED, BIM.",
    "Process modeling in Aspen Plus and Aspen HYSYS, P&ID development, HAZOP.",
    "Medical device quality: ISO 13485, FDA 510(k), cGMP, CAPA, Minitab, Lean Six Sigma.",
  ].join("\n");
  const kws1 = extract(civilChem);
  for (const expected of [
    "Revit",
    "AutoCAD Civil 3D",
    "ArcGIS",
    "HEC-RAS",
    "Primavera P6",
    "LEED",
    "BIM",
    "Aspen Plus",
    "Aspen HYSYS",
    "P&ID",
    "HAZOP",
    "ISO 13485",
    "FDA 510(k)",
    "cGMP",
    "CAPA",
    "Minitab",
    "Lean Six Sigma",
  ]) {
    expect(kws1).toContain(expected);
  }

  const science = [
    "Research Scientist",
    "Lab skills: PCR, qPCR, ELISA, Western blot, CRISPR, NGS, HPLC, GC-MS.",
    "Data analysis & writing: GraphPad Prism, SPSS, Stata, LaTeX, MATLAB, Econometrics.",
  ].join("\n");
  const kws2 = extract(science);
  for (const expected of [
    "PCR",
    "qPCR",
    "ELISA",
    "Western blot",
    "CRISPR",
    "Next-generation sequencing",
    "HPLC",
    "GC-MS",
    "GraphPad Prism",
    "SPSS",
    "Stata",
    "LaTeX",
    "MATLAB",
    "Econometrics",
  ]) {
    expect(kws2).toContain(expected);
  }
});

test("extracts business, finance, marketing, HR, healthcare, legal, and design keywords", () => {
  const bizFin = [
    "Finance & Strategy Manager",
    "Build 3-statement financial modeling, DCF, and LBO valuations using Bloomberg Terminal, Capital IQ, and PitchBook.",
    "Knowledge of US GAAP, SOX compliance, FP&A, M&A diligence, SAP S/4HANA, NetSuite, QuickBooks, Sage Intacct, and PowerPoint.",
  ].join("\n");
  const kwsBiz = extract(bizFin);
  for (const expected of [
    "Financial modeling",
    "DCF",
    "LBO",
    "Bloomberg Terminal",
    "Capital IQ",
    "PitchBook",
    "GAAP",
    "SOX compliance",
    "FP&A",
    "M&A",
    "SAP S/4HANA",
    "NetSuite",
    "QuickBooks",
    "Sage ERP",
    "PowerPoint",
  ]) {
    expect(kwsBiz).toContain(expected);
  }

  const crossFunctional = [
    "Cross-Functional Operations, Growth & People Systems",
    "Product & SCM: OKRs, KPIs, SAFe Agile, Supply chain management, MRP, WMS, Procurement.",
    "Growth & Sales: SEO, GA4, HubSpot, Marketo, MEDDPICC, Salesforce.",
    "HR, Care, Legal & Design: Workday, Greenhouse, SHRM, Epic EHR, ICD-10, Clinical trials, Westlaw, e-Discovery, Photoshop, Blender, UI/UX.",
  ].join("\n");
  const kwsCross = extract(crossFunctional);
  for (const expected of [
    "OKRs",
    "KPIs",
    "SAFe Agile",
    "Supply chain management",
    "MRP",
    "WMS",
    "Procurement",
    "SEO",
    "Google Analytics",
    "HubSpot",
    "Marketo",
    "MEDDPICC",
    "Salesforce",
    "Workday",
    "Greenhouse",
    "SHRM",
    "Epic EHR",
    "ICD-10",
    "Clinical trials",
    "Westlaw",
    "E-discovery",
    "Photoshop",
    "Blender",
    "UI/UX",
  ]) {
    expect(kwsCross).toContain(expected);
  }
});

test("extracts non-technical workplace skills as soft concepts without breaking bullet fact checks", () => {
  const jd = [
    "Operations Program Lead",
    "Strong stakeholder management, conflict resolution, negotiation, critical thinking, and strategic planning.",
    "Lead budget management, time management, public speaking, and continuous improvement.",
  ].join("\n");

  const kws = extract(jd);
  for (const softSkill of [
    "Stakeholder management",
    "Conflict resolution",
    "Negotiation",
    "Critical thinking",
    "Strategic planning",
    "Budget management",
    "Time management",
    "Public speaking",
    "Continuous improvement",
  ]) {
    expect(kws).toContain(softSkill);
    expect(findConcept(softSkill)?.soft).toBe(true);
  }

  const profile = ProfileSchema.parse({
    experience: [
      {
        id: "mech",
        company: "Acme Robotics",
        title: "Mechanical Engineer",
        start: "2023",
        end: "Present",
        bullets: [
          "Designed CNC machined enclosures in SolidWorks and ran ANSYS FEA simulations, cutting mass by 18%.",
        ],
      },
    ],
  });
  const exp = {
    mech: [
      "Engineered CNC machined enclosures in SolidWorks with ANSYS FEA, cutting mass by 18%",
    ],
  };
  expect(guardResumeBulletFacts(profile, exp, {}, jd)).toEqual([]);
});

test("does not false-match everyday English prose or ambiguous abbreviations", () => {
  const prose = [
    "Be fluent in Spanish and able to sketch out your ideas on a busy workday.",
    "Reduce greenhouse gases, build unity of purpose, and run a blender in the kitchen.",
    "Pull the lever arm toward the maple tree near Maple St. for $500 CAD currency.",
    "Avoid spending 100k CAD or quoting CAD 500 on linear regression problems.",
    "Study the crystal lattice structure for 5 seconds and 5s intervals.",
    "Worked 40 HR/week in a safe environment with a sage advisor.",
    "Had no notion that this epic story about the inventor of the wheel won praise.",
    "Build services in Python and Kafka. Work with partner teams.",
  ].join("\n");

  expect(extract(prose)).toEqual(["Apache Kafka", "Python"]);

  const matched = matchJdKeywords("SolidWorks, GD&T, Altium Designer, DCF", {
    skills: ["SolidWorks", "GD&T"],
  });
  expect(matched.matched).toEqual(["SolidWorks", "GD&T"]);
  expect(matched.missing).toEqual(["Altium Designer", "DCF"]);
  expect(matched.score).toBe(50);
});
