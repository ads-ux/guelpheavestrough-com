// ============================================================================
// WeProvideLeads -> Meinhaus Lead Import API  (shared library)
//
// Pushes ONE lead per call to POST https://meinhaus.ca/lead-gen/leads
// Spec: "Lead Import API - Meinhaus" (Sept 2026).
//   - Bearer token in MEINHAUS_API_TOKEN (Netlify env var, Secret)
//   - At least one of email / phone required (422 otherwise)
//   - external_ref = our idempotency key; same ref within ~14 days returns the
//     original lead with isNewLead:false instead of creating a duplicate
//   - Rate limit 30 req/min per token -> we retry 429/5xx with backoff
//
// Zero npm deps. Runs on Netlify Functions (Node 18+, global fetch).
// ============================================================================

const MEINHAUS_ENDPOINT = 'https://meinhaus.ca/lead-gen/leads';

// ---------------------------------------------------------------------------
// WHICH SITES PUSH TO MEINHAUS.
// Key = site hostname (as Netlify reports it in payload.site_url) OR the
// Twilio PHONE_CONFIG "site" label. `enabled:false` keeps a site mapped but
// silent — flip to true the day Erik agrees to terms for that trade.
// ---------------------------------------------------------------------------
// 2026-12-14 (Mark): no longer working with Meinhaus. EVERY site disabled; pushLead skips all.
const SITES = {
  // --- 2026-10-24 batch: K-W-C drywall / hydrovac / tree / electricians / gutter / eavestrough ---
  'kitchenerdrywalling.ca':             { enabled: false, trade: 'Drywalling',                                           label: 'Kitchener Drywalling', domain: 'kitchenerdrywalling.ca' },
  'Kitchener Drywalling':               { enabled: false, trade: 'Drywalling',                                           label: 'Kitchener Drywalling', domain: 'kitchenerdrywalling.ca' },
  'waterloodrywalling.ca':              { enabled: false, trade: 'Drywalling',                                           label: 'Waterloo Drywalling', domain: 'waterloodrywalling.ca' },
  'Waterloo Drywalling':                { enabled: false, trade: 'Drywalling',                                           label: 'Waterloo Drywalling', domain: 'waterloodrywalling.ca' },
  'cambridgedrywalling.ca':             { enabled: false, trade: 'Drywalling',                                           label: 'Cambridge Drywalling', domain: 'cambridgedrywalling.ca' },
  'Cambridge Drywalling':               { enabled: false, trade: 'Drywalling',                                           label: 'Cambridge Drywalling', domain: 'cambridgedrywalling.ca' },
  'kitchenerhydrovac.ca':               { enabled: false, trade: 'Hydrovac Excavation',                                  label: 'Kitchener Hydrovac', domain: 'kitchenerhydrovac.ca' },
  'Kitchener Hydrovac':                 { enabled: false, trade: 'Hydrovac Excavation',                                  label: 'Kitchener Hydrovac', domain: 'kitchenerhydrovac.ca' },
  'waterloohydrovac.ca':                { enabled: false, trade: 'Hydrovac Excavation',                                  label: 'Waterloo Hydrovac', domain: 'waterloohydrovac.ca' },
  'Waterloo Hydrovac':                  { enabled: false, trade: 'Hydrovac Excavation',                                  label: 'Waterloo Hydrovac', domain: 'waterloohydrovac.ca' },
  'cambridgehydrovac.ca':               { enabled: false, trade: 'Hydrovac Excavation',                                  label: 'Cambridge Hydrovac', domain: 'cambridgehydrovac.ca' },
  'Cambridge Hydrovac':                 { enabled: false, trade: 'Hydrovac Excavation',                                  label: 'Cambridge Hydrovac', domain: 'cambridgehydrovac.ca' },
  'kitchenertreeremoval.ca':            { enabled: false, trade: 'Tree Service',                                         label: 'Kitchener Tree Removal', domain: 'kitchenertreeremoval.ca' },
  'Kitchener Tree Removal':             { enabled: false, trade: 'Tree Service',                                         label: 'Kitchener Tree Removal', domain: 'kitchenertreeremoval.ca' },
  'cambridgetreeremoval.ca':            { enabled: false, trade: 'Tree Service',                                         label: 'Cambridge Tree Removal', domain: 'cambridgetreeremoval.ca' },
  'Cambridge Tree Removal':             { enabled: false, trade: 'Tree Service',                                         label: 'Cambridge Tree Removal', domain: 'cambridgetreeremoval.ca' },
  'waterlootreeremoval.ca':             { enabled: false, trade: 'Tree Service',                                         label: 'Waterloo Tree Removal', domain: 'waterlootreeremoval.ca' },
  'Waterloo Tree Removal':              { enabled: false, trade: 'Tree Service',                                         label: 'Waterloo Tree Removal', domain: 'waterlootreeremoval.ca' },
  'kitchenerelectricians.ca':           { enabled: false, trade: 'Electrical',                                           label: 'Kitchener Electricians', domain: 'kitchenerelectricians.ca' },
  'Kitchener Electricians':             { enabled: false, trade: 'Electrical',                                           label: 'Kitchener Electricians', domain: 'kitchenerelectricians.ca' },
  'cambridgeelectricians.ca':           { enabled: false, trade: 'Electrical',                                           label: 'Cambridge Electricians', domain: 'cambridgeelectricians.ca' },
  'Cambridge Electricians':             { enabled: false, trade: 'Electrical',                                           label: 'Cambridge Electricians', domain: 'cambridgeelectricians.ca' },
  'cambridgeguttercleaning.ca':         { enabled: false, trade: 'Eavestrough',                                          label: 'Cambridge Gutter Cleaning', domain: 'cambridgeguttercleaning.ca' },
  'Cambridge Gutter Cleaning':          { enabled: false, trade: 'Eavestrough',                                          label: 'Cambridge Gutter Cleaning', domain: 'cambridgeguttercleaning.ca' },
  'kitchenerguttercleaning.ca':         { enabled: false, trade: 'Eavestrough',                                          label: 'Kitchener Gutter Cleaning', domain: 'kitchenerguttercleaning.ca' },
  'Kitchener Gutter Cleaning':          { enabled: false, trade: 'Eavestrough',                                          label: 'Kitchener Gutter Cleaning', domain: 'kitchenerguttercleaning.ca' },
  'waterlooguttercleaning.ca':          { enabled: false, trade: 'Eavestrough',                                          label: 'Waterloo Gutter Cleaning', domain: 'waterlooguttercleaning.ca' },
  'Waterloo Gutter Cleaning':           { enabled: false, trade: 'Eavestrough',                                          label: 'Waterloo Gutter Cleaning', domain: 'waterlooguttercleaning.ca' },
  'kitchenereavestrough.ca':            { enabled: false, trade: 'Eavestrough',                                          label: 'Kitchener Eavestrough', domain: 'kitchenereavestrough.ca' },
  'Kitchener Eavestrough':              { enabled: false, trade: 'Eavestrough',                                          label: 'Kitchener Eavestrough', domain: 'kitchenereavestrough.ca' },
  'cambridgeeavestrough.ca':            { enabled: false, trade: 'Eavestrough',                                          label: 'Cambridge Eavestrough', domain: 'cambridgeeavestrough.ca' },
  'Cambridge Eavestrough':              { enabled: false, trade: 'Eavestrough',                                          label: 'Cambridge Eavestrough', domain: 'cambridgeeavestrough.ca' },
  // ---- PAID: $500 + HST / month, exclusive, since Sep 2026 ----
  // 2026-11-28 (Mark): Guelph Eavestrough off Meinhaus for good, all leads to Patrick (RoofGutters)
  'guelpheavestrough.com':        { enabled: false, trade: 'Eavestrough',            label: 'Guelph Eavestrough', domain: 'guelpheavestrough.com' },
  'Guelph Eavestrough':           { enabled: false, trade: 'Eavestrough',            label: 'Guelph Eavestrough', domain: 'guelpheavestrough.com' },

  // ---- FREE TEST → $750/mo offer sent Sep 2026. ON since 2026-09-20 (Mark) ----
  'guelphdrywalling.com':         { enabled: false, trade: 'Drywalling',             label: 'Guelph Drywalling', domain: 'guelphdrywalling.com' },
  'Guelph Drywalling':            { enabled: false, trade: 'Drywalling',             label: 'Guelph Drywalling', domain: 'guelphdrywalling.com' },
  // 2026-11-16: Orangeville Drywalling moved to Meinhaus (PJ passed on out-of-area leads)
  'orangevilledrywalling.com':    { enabled: false, trade: 'Drywalling',             label: 'Orangeville Drywalling', domain: 'orangevilledrywalling.com' },
  'Orangeville Drywalling':       { enabled: false, trade: 'Drywalling',             label: 'Orangeville Drywalling', domain: 'orangevilledrywalling.com' },

  // ---- ON since 2026-09-22 (Mark): Guelph Basement Waterproofing ----
  // ---- NOT YET SOLD — mapped so enabling is a one-word change ----
  'guelphbasementwaterproofing.com': { enabled: false, trade: 'Basement Waterproofing', label: 'Guelph Basement Waterproofing', domain: 'guelphbasementwaterproofing.com' },
  'Guelph Basement Waterproofing':   { enabled: false, trade: 'Basement Waterproofing', label: 'Guelph Basement Waterproofing', domain: 'guelphbasementwaterproofing.com' },
  // ---- ON since 2026-09-30 (Mark): Guelph Electrical — Brad/Electrical Measures withdrew, site handed to Meinhaus ----
  'guelphelectrical.com':         { enabled: false, trade: 'Electrical',             label: 'Guelph Electrical', domain: 'guelphelectrical.com' },
  'Guelph Electrical':            { enabled: false, trade: 'Electrical',             label: 'Guelph Electrical', domain: 'guelphelectrical.com' },

  // ---- ON since 2026-10-01 (Mark): Guelph Tree Service — site handed to Meinhaus ----
  'guelphtreeservice.com':        { enabled: false, trade: 'Tree Service',           label: 'Guelph Tree Service', domain: 'guelphtreeservice.com' },
  'Guelph Tree Service':          { enabled: false, trade: 'Tree Service',           label: 'Guelph Tree Service', domain: 'guelphtreeservice.com' },


  // ---- ON since 2026-10-08 (Mark): handover of the unpartnered Guelph inventory ----
  'guelphinterlocking.com':            { enabled: false, trade: 'Interlocking',              label: 'Guelph Interlocking', domain: 'guelphinterlocking.com' },
  // ---- ON since 2026-10-14 (Mark): Mo cut from guelphgaragedoor.com, site handed to Meinhaus ----
  'guelphgaragedoor.com':              { enabled: false, trade: 'Garage Door',                label: 'Guelph Garage Door', domain: 'guelphgaragedoor.com' },
  'Guelph Garage Door':                { enabled: false, trade: 'Garage Door',                label: 'Guelph Garage Door', domain: 'guelphgaragedoor.com' },
  // ---- ON since 2026-10-14 (Mark): guelphhydrovac.com handed to Meinhaus (unpartnered since Kyle Robinson came off 2026-09-22) ----
  'guelphhydrovac.com':                { enabled: false, trade: 'Hydrovac Excavation',       label: 'Guelph Hydrovac', domain: 'guelphhydrovac.com' },
  'Guelph Hydrovac':                   { enabled: false, trade: 'Hydrovac Excavation',       label: 'Guelph Hydrovac', domain: 'guelphhydrovac.com' },
  // ---- ON since 2026-10-17 (Mark): waterlooheating.ca handed to Meinhaus (unpartnered, voicemail-only) ----
  'waterlooheating.ca':                { enabled: false, trade: 'Heating & HVAC',             label: 'Waterloo Heating', domain: 'waterlooheating.ca' },
  'Waterloo Heating':                  { enabled: false, trade: 'Heating & HVAC',             label: 'Waterloo Heating', domain: 'waterlooheating.ca' },
  // ---- ON since 2026-10-17 (Mark): waterloohandyman.ca handed to Meinhaus (unpartnered) ----
  'waterloohandyman.ca':               { enabled: false, trade: 'Handyman',                   label: 'Waterloo Handyman', domain: 'waterloohandyman.ca' },
  'Waterloo Handyman':                 { enabled: false, trade: 'Handyman',                   label: 'Waterloo Handyman', domain: 'waterloohandyman.ca' },
  // ---- ON since 2026-11-09 (Mark): handymancambridge.com handed to Meinhaus (was unwired, voicemail-only) ----
  'handymancambridge.com':             { enabled: false, trade: 'Handyman',                   label: 'Handyman Cambridge', domain: 'handymancambridge.com' },
  'Handyman Cambridge':                { enabled: false, trade: 'Handyman',                   label: 'Handyman Cambridge', domain: 'handymancambridge.com' },
  // ---- ON since 2026-10-17 (Mark): AIS Inc cut from all four gas/appliance sites, handed to Meinhaus ----
  'guelphgasfitter.com':               { enabled: false, trade: 'Gas Fitting',                label: 'Guelph Gas Fitter', domain: 'guelphgasfitter.com' },
  'Guelph Gas Fitter':                 { enabled: false, trade: 'Gas Fitting',                label: 'Guelph Gas Fitter', domain: 'guelphgasfitter.com' },
  'guelphfurnaceinstallation.com':     { enabled: false, trade: 'Furnace Installation',       label: 'Guelph Furnace Installation', domain: 'guelphfurnaceinstallation.com' },
  'Guelph Furnace Installation':       { enabled: false, trade: 'Furnace Installation',       label: 'Guelph Furnace Installation', domain: 'guelphfurnaceinstallation.com' },
  'kwgasfitter.com':                   { enabled: false, trade: 'Gas Fitting',                label: 'KW Gas Fitter', domain: 'kwgasfitter.com' },
  'KW Gas Fitter':                     { enabled: false, trade: 'Gas Fitting',                label: 'KW Gas Fitter', domain: 'kwgasfitter.com' },
  'kwapplianceinstallation.com':       { enabled: false, trade: 'Appliance Installation',     label: 'KW Appliance Installation', domain: 'kwapplianceinstallation.com' },
  'KW Appliance Installation':         { enabled: false, trade: 'Appliance Installation',     label: 'KW Appliance Installation', domain: 'kwapplianceinstallation.com' },
  // ---- ON since 2026-10-17 (Mark): the three painting sites wired - painting is named in the paid 60-lead block ----
  'guelphpaintingco.com':              { enabled: false, trade: 'Painting',                   label: 'Guelph Painting Co.', domain: 'guelphpaintingco.com' },
  'Guelph Painting Co.':               { enabled: false, trade: 'Painting',                   label: 'Guelph Painting Co.', domain: 'guelphpaintingco.com' },
  'kitchenerhousepainters.com':        { enabled: false, trade: 'Painting',                   label: 'Kitchener House Painters', domain: 'kitchenerhousepainters.com' },
  'Kitchener House Painters':          { enabled: false, trade: 'Painting',                   label: 'Kitchener House Painters', domain: 'kitchenerhousepainters.com' },
  'waterloopainters.ca':               { enabled: false, trade: 'Painting',                   label: 'Waterloo Painters', domain: 'waterloopainters.ca' },
  'Waterloo Painters':                 { enabled: false, trade: 'Painting',                   label: 'Waterloo Painters', domain: 'waterloopainters.ca' },
  // ---- ON since 2026-10-14 (Mark): fencing handed to Meinhaus across all four cities (Mike/Zack passed 2026-10-14) ----
  'guelphfencing.com':                 { enabled: false, trade: 'Fencing',                   label: 'Guelph Fencing', domain: 'guelphfencing.com' },
  'Guelph Fencing':                    { enabled: false, trade: 'Fencing',                   label: 'Guelph Fencing', domain: 'guelphfencing.com' },
  'kitchenerfencing.ca':               { enabled: false, trade: 'Fencing',                   label: 'Kitchener Fencing', domain: 'kitchenerfencing.ca' },
  'Kitchener Fencing':                 { enabled: false, trade: 'Fencing',                   label: 'Kitchener Fencing', domain: 'kitchenerfencing.ca' },
  'waterloofencing.ca':                { enabled: false, trade: 'Fencing',                   label: 'Waterloo Fencing', domain: 'waterloofencing.ca' },
  'Waterloo Fencing':                  { enabled: false, trade: 'Fencing',                   label: 'Waterloo Fencing', domain: 'waterloofencing.ca' },
  'cambridgefencing.ca':               { enabled: false, trade: 'Fencing',                   label: 'Cambridge Fencing', domain: 'cambridgefencing.ca' },
  'Cambridge Fencing':                 { enabled: false, trade: 'Fencing',                   label: 'Cambridge Fencing', domain: 'cambridgefencing.ca' },
  'Guelph Interlocking':               { enabled: false, trade: 'Interlocking',              label: 'Guelph Interlocking', domain: 'guelphinterlocking.com' },
  'guelphroofers.com':                 { enabled: false, trade: 'Roofing',                   label: 'Guelph Roofers', domain: 'guelphroofers.com' },
  'Guelph Roofers':                    { enabled: false, trade: 'Roofing',                   label: 'Guelph Roofers', domain: 'guelphroofers.com' },
  // ---- ON since 2026-10-08 (Mark): first Kitchener-Waterloo site handed to Meinhaus ----
  'kitchenerroofing.ca':              { enabled: false, trade: 'Roofing',                   label: 'Kitchener Roofing', domain: 'kitchenerroofing.ca' },
  'Kitchener Roofing':                 { enabled: false, trade: 'Roofing',                   label: 'Kitchener Roofing', domain: 'kitchenerroofing.ca' },
  'kwcpolymericsand.com':             { enabled: false, trade: 'Interlocking',              label: 'KWC Interlock & Polymeric Sand', domain: 'kwcpolymericsand.com' },
  'KWC Interlock & Polymeric Sand':   { enabled: false, trade: 'Interlocking',              label: 'KWC Interlock & Polymeric Sand', domain: 'kwcpolymericsand.com' },
  'cambridgekitchenrenovation.ca':    { enabled: false, trade: 'Kitchen Renovation',        label: 'Cambridge Kitchen Renovation', domain: 'cambridgekitchenrenovation.ca' },
  'Cambridge Kitchen Renovation':     { enabled: false, trade: 'Kitchen Renovation',        label: 'Cambridge Kitchen Renovation', domain: 'cambridgekitchenrenovation.ca' },
  'cambridgebathroomrenovation.ca':   { enabled: false, trade: 'Bathroom Renovation',      label: 'Cambridge Bathroom Renovation', domain: 'cambridgebathroomrenovation.ca' },
  'Cambridge Bathroom Renovation':    { enabled: false, trade: 'Bathroom Renovation',      label: 'Cambridge Bathroom Renovation', domain: 'cambridgebathroomrenovation.ca' },
  'kitchenerkitchenrenovation.ca':    { enabled: false, trade: 'Kitchen Renovation',       label: 'Kitchener Kitchen Renovation', domain: 'kitchenerkitchenrenovation.ca' },
  'Kitchener Kitchen Renovation':     { enabled: false, trade: 'Kitchen Renovation',       label: 'Kitchener Kitchen Renovation', domain: 'kitchenerkitchenrenovation.ca' },
  'kitchenerbathroomrenovation.ca':   { enabled: false, trade: 'Bathroom Renovation',      label: 'Kitchener Bathroom Renovation', domain: 'kitchenerbathroomrenovation.ca' },
  'Kitchener Bathroom Renovation':    { enabled: false, trade: 'Bathroom Renovation',      label: 'Kitchener Bathroom Renovation', domain: 'kitchenerbathroomrenovation.ca' },
  'kitchenerbasementrenovation.ca':   { enabled: false, trade: 'Basement Renovation',      label: 'Kitchener Basement Renovation', domain: 'kitchenerbasementrenovation.ca' },
  'Kitchener Basement Renovation':    { enabled: false, trade: 'Basement Renovation',      label: 'Kitchener Basement Renovation', domain: 'kitchenerbasementrenovation.ca' },
  'kitchenerhomeadditions.com':       { enabled: false, trade: 'Home Additions',           label: 'Kitchener Home Additions', domain: 'kitchenerhomeadditions.com' },
  'Kitchener Home Additions':         { enabled: false, trade: 'Home Additions',           label: 'Kitchener Home Additions', domain: 'kitchenerhomeadditions.com' },
  'kitchenercustomhomebuilder.ca':    { enabled: false, trade: 'Custom Home Building',     label: 'Kitchener Custom Home Builder', domain: 'kitchenercustomhomebuilder.ca' },
  'Kitchener Custom Home Builder':    { enabled: false, trade: 'Custom Home Building',     label: 'Kitchener Custom Home Builder', domain: 'kitchenercustomhomebuilder.ca' },
  'waterlookitchenrenovation.ca':     { enabled: false, trade: 'Kitchen Renovation',       label: 'Waterloo Kitchen Renovation', domain: 'waterlookitchenrenovation.ca' },
  'Waterloo Kitchen Renovation':      { enabled: false, trade: 'Kitchen Renovation',       label: 'Waterloo Kitchen Renovation', domain: 'waterlookitchenrenovation.ca' },
  'waterloobathroomrenovation.ca':    { enabled: false, trade: 'Bathroom Renovation',      label: 'Waterloo Bathroom Renovation', domain: 'waterloobathroomrenovation.ca' },
  'Waterloo Bathroom Renovation':     { enabled: false, trade: 'Bathroom Renovation',      label: 'Waterloo Bathroom Renovation', domain: 'waterloobathroomrenovation.ca' },
  'waterloobasementrenovation.ca':    { enabled: false, trade: 'Basement Renovation',      label: 'Waterloo Basement Renovation', domain: 'waterloobasementrenovation.ca' },
  'Waterloo Basement Renovation':     { enabled: false, trade: 'Basement Renovation',      label: 'Waterloo Basement Renovation', domain: 'waterloobasementrenovation.ca' },
  'woodstockbasementrenovation.ca':   { enabled: false, trade: 'Basement Renovation',      label: 'Woodstock Basement Renovation', domain: 'woodstockbasementrenovation.ca' },
  'Woodstock Basement Renovation':    { enabled: false, trade: 'Basement Renovation',      label: 'Woodstock Basement Renovation', domain: 'woodstockbasementrenovation.ca' },
  'woodstockhomerenovation.ca':       { enabled: false, trade: 'Home Renovation',          label: 'Woodstock Home Renovation', domain: 'woodstockhomerenovation.ca' },
  'Woodstock Home Renovation':        { enabled: false, trade: 'Home Renovation',          label: 'Woodstock Home Renovation', domain: 'woodstockhomerenovation.ca' },
  'guelphexcavation.com':              { enabled: false, trade: 'Excavation',                label: 'Guelph Excavation', domain: 'guelphexcavation.com' },
  'Guelph Excavation':                 { enabled: false, trade: 'Excavation',                label: 'Guelph Excavation', domain: 'guelphexcavation.com' },
  'guelphairconditioning.com':         { enabled: false, trade: 'Air Conditioning & HVAC',   label: 'Guelph Air Conditioning', domain: 'guelphairconditioning.com' },
  'Guelph Air Conditioning':           { enabled: false, trade: 'Air Conditioning & HVAC',   label: 'Guelph Air Conditioning', domain: 'guelphairconditioning.com' },
  'guelphgeneralcontractor.com':       { enabled: false, trade: 'General Contracting',       label: 'Guelph General Contractor', domain: 'guelphgeneralcontractor.com' },
  'Guelph General Contractor':         { enabled: false, trade: 'General Contracting',       label: 'Guelph General Contractor', domain: 'guelphgeneralcontractor.com' },
  'guelphwildliferemoval.com':         { enabled: false, trade: 'Wildlife Removal',          label: 'Guelph Wildlife Removal', domain: 'guelphwildliferemoval.com' },
  'Guelph Wildlife Removal':           { enabled: false, trade: 'Wildlife Removal',          label: 'Guelph Wildlife Removal', domain: 'guelphwildliferemoval.com' },
  'guelphductcleaning.com':            { enabled: false,  trade: 'Duct Cleaning',             label: 'Guelph Duct Cleaning', domain: 'guelphductcleaning.com' },
  'Guelph Duct Cleaning':              { enabled: false,  trade: 'Duct Cleaning',             label: 'Guelph Duct Cleaning', domain: 'guelphductcleaning.com' },
  'guelphinsulation.com':              { enabled: false, trade: 'Insulation',                label: 'Guelph Insulation', domain: 'guelphinsulation.com' },
  'Guelph Insulation':                 { enabled: false, trade: 'Insulation',                label: 'Guelph Insulation', domain: 'guelphinsulation.com' },
  'guelphsiding.com':                  { enabled: false, trade: 'Siding',                    label: 'Guelph Siding', domain: 'guelphsiding.com' },
  'Guelph Siding':                     { enabled: false, trade: 'Siding',                    label: 'Guelph Siding', domain: 'guelphsiding.com' },
  'guelphflooringpros.com':            { enabled: false, trade: 'Flooring',                  label: 'Guelph Flooring Pros', domain: 'guelphflooringpros.com' },
  'Guelph Flooring Pros':              { enabled: false, trade: 'Flooring',                  label: 'Guelph Flooring Pros', domain: 'guelphflooringpros.com' },
  'guelphconcretepro.com':             { enabled: false, trade: 'Concrete',                  label: 'Guelph Concrete Pro', domain: 'guelphconcretepro.com' },
  'Guelph Concrete Pro':               { enabled: false, trade: 'Concrete',                  label: 'Guelph Concrete Pro', domain: 'guelphconcretepro.com' },
  'guelphbasementrenovation.com':      { enabled: false, trade: 'Basement Renovation',       label: 'Guelph Basement Renovation', domain: 'guelphbasementrenovation.com' },
  'Guelph Basement Renovation':        { enabled: false, trade: 'Basement Renovation',       label: 'Guelph Basement Renovation', domain: 'guelphbasementrenovation.com' },
  'guelphhousecleaning.com':           { enabled: false, trade: 'House Cleaning',            label: 'Guelph House Cleaning', domain: 'guelphhousecleaning.com' },
  'Guelph House Cleaning':             { enabled: false, trade: 'House Cleaning',            label: 'Guelph House Cleaning', domain: 'guelphhousecleaning.com' },
  'guelphfoundationrepair.com':      { enabled: false, trade: 'Foundation Repair',      label: 'Guelph Foundation Repair', domain: 'guelphfoundationrepair.com' },
  'Guelph Foundation Repair':        { enabled: false, trade: 'Foundation Repair',      label: 'Guelph Foundation Repair', domain: 'guelphfoundationrepair.com' },
  'guelphplumbers.ca':               { enabled: false, trade: 'Plumbing',               label: 'Guelph Plumbers', domain: 'guelphplumbers.ca' },
  'Guelph Plumbers':                 { enabled: false, trade: 'Plumbing',               label: 'Guelph Plumbers', domain: 'guelphplumbers.ca' },

  // ---- 2026-10-28: unwired live sites moved to Meinhaus at $30/lead (Mark) ----
  'guelphwindows.ca':                  { enabled: false, trade: 'Windows',                   label: 'Guelph Windows', domain: 'guelphwindows.ca' },
  'Guelph Windows':                    { enabled: false, trade: 'Windows',                   label: 'Guelph Windows', domain: 'guelphwindows.ca' },
  'waterloowindows.ca':                { enabled: false, trade: 'Windows',                   label: 'Waterloo Windows & Doors', domain: 'waterloowindows.ca' },
  'Waterloo Windows & Doors':          { enabled: false, trade: 'Windows',                   label: 'Waterloo Windows & Doors', domain: 'waterloowindows.ca' },
  'guelphwindowreplacement.com':       { enabled: false, trade: 'Windows',                   label: 'Guelph Window Replacement', domain: 'guelphwindowreplacement.com' },
  'Guelph Window Replacement':         { enabled: false, trade: 'Windows',                   label: 'Guelph Window Replacement', domain: 'guelphwindowreplacement.com' },
  'guelphhandymen.com':                { enabled: false, trade: 'Handyman',                  label: 'Guelph Handymen', domain: 'guelphhandymen.com' },
  'Guelph Handymen':                   { enabled: false, trade: 'Handyman',                  label: 'Guelph Handymen', domain: 'guelphhandymen.com' },
  'guelphdrainservice.com':            { enabled: false, trade: 'Drain Service',             label: 'Guelph Drain Service', domain: 'guelphdrainservice.com' },
  'Guelph Drain Service':              { enabled: false, trade: 'Drain Service',             label: 'Guelph Drain Service', domain: 'guelphdrainservice.com' },
  'guelphwatertreatment.com':          { enabled: false, trade: 'Water Treatment',           label: 'Guelph Water Treatment', domain: 'guelphwatertreatment.com' },
  'Guelph Water Treatment':            { enabled: false, trade: 'Water Treatment',           label: 'Guelph Water Treatment', domain: 'guelphwatertreatment.com' },
  'cambridgeplumbers.ca':              { enabled: false, trade: 'Plumbing',                  label: 'Cambridge Plumbers', domain: 'cambridgeplumbers.ca' },
  'Cambridge Plumbers':                { enabled: false, trade: 'Plumbing',                  label: 'Cambridge Plumbers', domain: 'cambridgeplumbers.ca' },
  'kitchenerplumbingco.com':           { enabled: false, trade: 'Plumbing',                  label: 'Kitchener Plumbing Co.', domain: 'kitchenerplumbingco.com' },
  'Kitchener Plumbing Co.':            { enabled: false, trade: 'Plumbing',                  label: 'Kitchener Plumbing Co.', domain: 'kitchenerplumbingco.com' },
  'waterlooplumbingco.ca':             { enabled: false, trade: 'Plumbing',                  label: 'Waterloo Plumbing Co.', domain: 'waterlooplumbingco.ca' },
  'Waterloo Plumbing Co.':             { enabled: false, trade: 'Plumbing',                  label: 'Waterloo Plumbing Co.', domain: 'waterlooplumbingco.ca' },
  'cambridgefurnacerepair.ca':         { enabled: false, trade: 'Furnace Repair',            label: 'Cambridge Furnace Repair', domain: 'cambridgefurnacerepair.ca' },
  'Cambridge Furnace Repair':          { enabled: false, trade: 'Furnace Repair',            label: 'Cambridge Furnace Repair', domain: 'cambridgefurnacerepair.ca' },
  'cambridgehvac.ca':                  { enabled: false, trade: 'HVAC',                      label: 'Cambridge HVAC', domain: 'cambridgehvac.ca' },
  'Cambridge HVAC':                    { enabled: false, trade: 'HVAC',                      label: 'Cambridge HVAC', domain: 'cambridgehvac.ca' },
  'guelphheatingandcooling.com':       { enabled: false, trade: 'HVAC',                      label: 'Guelph Heating and Cooling', domain: 'guelphheatingandcooling.com' },
  'Guelph Heating and Cooling':        { enabled: false, trade: 'HVAC',                      label: 'Guelph Heating and Cooling', domain: 'guelphheatingandcooling.com' },
  'waterlooairconditioning.ca':        { enabled: false, trade: 'Air Conditioning',          label: 'Waterloo Air Conditioning', domain: 'waterlooairconditioning.ca' },
  'Waterloo Air Conditioning':         { enabled: false, trade: 'Air Conditioning',          label: 'Waterloo Air Conditioning', domain: 'waterlooairconditioning.ca' },
  'kwcpowerwashing.com':               { enabled: false, trade: 'Power Washing',             label: 'KWC Power Washing', domain: 'kwcpowerwashing.com' },
  'KWC Power Washing':                 { enabled: false, trade: 'Power Washing',             label: 'KWC Power Washing', domain: 'kwcpowerwashing.com' },
  'tricitypowerwashing.com':           { enabled: false, trade: 'Power Washing',             label: 'Tri-City Power Washing', domain: 'tricitypowerwashing.com' },
  'Tri-City Power Washing':            { enabled: false, trade: 'Power Washing',             label: 'Tri-City Power Washing', domain: 'tricitypowerwashing.com' },
  // ---- 2026-11-23 (Mark): Logan / CBM Exterior cut; Tri-City roof & gutter line + Guelph-KW Soft Washing moved to Meinhaus ----
  'Tri-City Roof & Gutter Cleaning':   { enabled: false, trade: 'Power Washing',             label: 'Tri-City Roof & Gutter Cleaning', domain: 'tricitypowerwashing.com' },
  'guelphkwpowerwashing.com':          { enabled: false, trade: 'Power Washing',             label: 'Guelph-KW Soft Washing', domain: 'guelphkwpowerwashing.com' },
  'Guelph-KW Soft Washing':            { enabled: false, trade: 'Power Washing',             label: 'Guelph-KW Soft Washing', domain: 'guelphkwpowerwashing.com' },
  'guelphdrivewaysealing.ca':          { enabled: false, trade: 'Driveway Sealing',          label: 'Guelph Driveway Sealing', domain: 'guelphdrivewaysealing.ca' },
  'Guelph Driveway Sealing':           { enabled: false, trade: 'Driveway Sealing',          label: 'Guelph Driveway Sealing', domain: 'guelphdrivewaysealing.ca' },
  'kwcdrivewaysealing.com':            { enabled: false, trade: 'Driveway Sealing',          label: 'KWC Driveway Sealing', domain: 'kwcdrivewaysealing.com' },
  'KWC Driveway Sealing':              { enabled: false, trade: 'Driveway Sealing',          label: 'KWC Driveway Sealing', domain: 'kwcdrivewaysealing.com' },
  'cambridgesiding.ca':                { enabled: false, trade: 'Siding',                    label: 'Cambridge Siding', domain: 'cambridgesiding.ca' },
  'Cambridge Siding':                  { enabled: false, trade: 'Siding',                    label: 'Cambridge Siding', domain: 'cambridgesiding.ca' },
  'kitchenersiding.ca':                { enabled: false, trade: 'Siding',                    label: 'Kitchener Siding', domain: 'kitchenersiding.ca' },
  'Kitchener Siding':                  { enabled: false, trade: 'Siding',                    label: 'Kitchener Siding', domain: 'kitchenersiding.ca' },
  'waterloosiding.ca':                 { enabled: false, trade: 'Siding',                    label: 'Waterloo Siding', domain: 'waterloosiding.ca' },
  'Waterloo Siding':                   { enabled: false, trade: 'Siding',                    label: 'Waterloo Siding', domain: 'waterloosiding.ca' },
  'cambridgewaterproofing.ca':         { enabled: false, trade: 'Basement Waterproofing',    label: 'Cambridge Waterproofing', domain: 'cambridgewaterproofing.ca' },
  'Cambridge Waterproofing':           { enabled: false, trade: 'Basement Waterproofing',    label: 'Cambridge Waterproofing', domain: 'cambridgewaterproofing.ca' },
  'cambridgeexcavation.ca':            { enabled: false, trade: 'Excavation',                label: 'Cambridge Excavation', domain: 'cambridgeexcavation.ca' },
  'Cambridge Excavation':              { enabled: false, trade: 'Excavation',                label: 'Cambridge Excavation', domain: 'cambridgeexcavation.ca' },
  'waterlooexcavation.ca':             { enabled: false, trade: 'Excavation',                label: 'Waterloo Excavation', domain: 'waterlooexcavation.ca' },
  'Waterloo Excavation':               { enabled: false, trade: 'Excavation',                label: 'Waterloo Excavation', domain: 'waterlooexcavation.ca' },
  'kitchenerexcavation.ca':            { enabled: false, trade: 'Excavation',                label: 'Kitchener Excavation', domain: 'kitchenerexcavation.ca' },
  'Kitchener Excavation':              { enabled: false, trade: 'Excavation',                label: 'Kitchener Excavation', domain: 'kitchenerexcavation.ca' },
  'guelphwaterdamage.com':             { enabled: false, trade: 'Water Damage Restoration',  label: 'Guelph Water Damage', domain: 'guelphwaterdamage.com' },
  'Guelph Water Damage':               { enabled: false, trade: 'Water Damage Restoration',  label: 'Guelph Water Damage', domain: 'guelphwaterdamage.com' },
  'waterloowaterdamage.ca':            { enabled: false, trade: 'Water Damage Restoration',  label: 'Waterloo Water Damage Restoration', domain: 'waterloowaterdamage.ca' },
  'Waterloo Water Damage Restoration': { enabled: false, trade: 'Water Damage Restoration',  label: 'Waterloo Water Damage Restoration', domain: 'waterloowaterdamage.ca' },
  'guelphdeckbuilder.com':             { enabled: false, trade: 'Deck Building',             label: 'Guelph Deck Builder', domain: 'guelphdeckbuilder.com' },
  'Guelph Deck Builder':               { enabled: false, trade: 'Deck Building',             label: 'Guelph Deck Builder', domain: 'guelphdeckbuilder.com' },
  'guelphgaragedoor.ca':               { enabled: false, trade: 'Garage Door',               label: 'Guelph Garage Door', domain: 'guelphgaragedoor.ca' },
  'guelphgaragedoorrepair.com':        { enabled: false, trade: 'Garage Door',               label: 'Guelph Garage Door Repair', domain: 'guelphgaragedoorrepair.com' },
  'Guelph Garage Door Repair':         { enabled: false, trade: 'Garage Door',               label: 'Guelph Garage Door Repair', domain: 'guelphgaragedoorrepair.com' },
  'kitchenergaragedoorrepair.ca':      { enabled: false, trade: 'Garage Door',               label: 'Kitchener Garage Door Repair', domain: 'kitchenergaragedoorrepair.ca' },
  'Kitchener Garage Door Repair':      { enabled: false, trade: 'Garage Door',               label: 'Kitchener Garage Door Repair', domain: 'kitchenergaragedoorrepair.ca' },
};

function siteFor(key) {
  if (!key) return null;
  const k = String(key).trim();
  if (SITES[k]) return { key: k, ...SITES[k] };
  // tolerate "https://guelpheavestrough.com/" or "www."
  const host = k.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').toLowerCase();
  if (SITES[host]) return { key: host, ...SITES[host] };
  return null;
}

function slug(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function digits(s) {
  return String(s || '').replace(/\D/g, '');
}

// Junk filter for web forms (2026-11-04, Mark): a lead whose phone is not a Canadian
// number is not pushed. Same area-code list as the Twilio voicemail function. Mark still
// gets the lead from the site's own Netlify email hook; the ledger shows
// "not sent: non-canadian-phone". Email-only leads (no phone) are unaffected.
// Trigger: bot hits 2026-11-03/04 from 315-879-6504 on guelphfencing + guelphappliancerepair.
const CA_AREA_CODES = new Set('204 226 236 249 250 257 263 289 306 343 354 365 367 368 382 387 403 416 418 428 431 437 438 450 468 474 506 514 519 548 579 581 584 587 604 613 639 647 672 683 705 709 742 753 778 780 782 807 819 825 867 873 879 902 905 942'.split(' '));
function isCanadianPhone(p) {
  let d = digits(p);
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 && CA_AREA_CODES.has(d.slice(0, 3));
}

// Structurally impossible phone numbers (2026-11-11, Mark). The area-code list above only
// checks the first three digits, so a bot that picks a real Canadian area code and a fake
// exchange sails straight through. 555 is reserved for fiction and can never be a live
// number; an exchange beginning 0 or 1 is invalid under the North American plan; a number
// whose last seven digits are all the same digit is a placeholder, not a phone.
// Pushed to Meinhaus before this filter existed: #1497 (Donald Moore, 416-555-2562, 8 Nov)
// and #1510 ("Matthew Anderson", 416-555-1880, 11 Nov). Both voided.
// NOTE: this also stops our own 555 test leads from reaching Meinhaus, which is wanted -
// use ?dryrun=1 to exercise the pipe instead of creating a lead in their account.
function fakePhoneReason(p) {
  let d = digits(p);
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  if (d.length !== 10) return null;
  const nxx = d.slice(3, 6);
  if (nxx === '555') return 'reserved-555-number';
  if (nxx[0] === '0' || nxx[0] === '1') return 'impossible-phone';
  if (/^(\d)\1{6}$/.test(d.slice(3))) return 'placeholder-phone';
  return null;
}

// Spam blocklist (2026-11-07, Mark): known spammers never reach Meinhaus, even if
// they switch to a Canadian number. AutoMaxRevenue ("Heath Carson", "Richard Baker",
// "Brady Randall", "Brandon Lewis", "Carl Osborne") hit 5 sites Nov 4-7 from one number.
// Mark still gets the submission email; the ledger shows "not sent: blocked-spammer".
// 416-855-8223 (2026-11-07, Mark): B2B finance cold-caller, asks for Erik by name, hits the
// Guelph Eavestrough line most weekdays since Oct 21. Pushed as leads #1443/#1451/#1465/#1467
// before this; those four are being retracted.
//   6473663881 - "Paul", cold B2B sales, hit Fencing and Tree Service 15 min apart (#1469/#1471).
//   9057987553 - cold sales dialler on Hydrovac (#1468).
const BLOCKED_PHONES = new Set(['4786062782', '4168558223', '6473663881', '9057987553']);
const BLOCKED_EMAIL_DOMAINS = ['automaxrevenue.com'];
function isBlockedSpammer(lead) {
  let d = digits(lead.phone);
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  if (d && BLOCKED_PHONES.has(d)) return true;
  const hay = [lead.email, lead.message, ...Object.values(lead.extra || {})].join(' ').toLowerCase();
  return BLOCKED_EMAIL_DOMAINS.some(dom => hay.includes(dom));
}

// ---------------------------------------------------------------------------
// Email-side junk check (2026-11-08, Mark). The non-Canadian filter only looks at
// the phone, so a submission with NO phone and a throwaway email walked straight in
// as lead #1494 ("Flood Test", lashondagerrie21170+s884679rytewy@hotmail.com, no phone).
// This runs ONLY when there is no phone at all, so a real lead that gives a number is
// never touched. Mark still gets the Netlify submission email either way.
// ---------------------------------------------------------------------------
const DISPOSABLE_EMAIL_DOMAINS = [
  'mailinator.com', 'guerrillamail.com', 'sharklasers.com', '10minutemail.com',
  'tempmail.com', 'temp-mail.org', 'throwawaymail.com', 'yopmail.com', 'getnada.com',
  'trashmail.com', 'dispostable.com', 'maildrop.cc', 'fakeinbox.com', 'mohmal.com',
  'emailinbox.top', 'luz.emailinbox.top', 'mailnesia.com', 'spam4.me', 'tempr.email',
];
function junkEmailReason(email, lead) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  const at = e.lastIndexOf('@');
  if (at < 1) return 'junk-email';
  const local = e.slice(0, at), domain = e.slice(at + 1);
  if (DISPOSABLE_EMAIL_DOMAINS.some(d => domain === d || domain.endsWith('.' + d))) return 'disposable-email';
  // A plus tag that is long and mixes letters and digits is a generated throwaway.
  // Short, human plus tags (alex+quotes@, jo+2026@) are left alone.
  const plus = local.indexOf('+');
  if (plus !== -1) {
    const tag = local.slice(plus + 1);
    if (tag.length >= 8 && /[a-z]/.test(tag) && /\d/.test(tag)) return 'generated-email-alias';
  }
  // Obvious test submissions, but only with no phone to call back on.
  const hay = [lead && lead.name, lead && lead.message].filter(Boolean).join(' ');
  if (/(^|\W)(test|testing)(\W|$)/i.test(hay)) return 'test-submission';
  return null;
}

function clip(s, n) {
  s = String(s == null ? '' : s);
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// ---------------------------------------------------------------------------
// Build the Meinhaus request body from a normalised WPL lead.
//   lead = { site, source, name, email, phone, address, message, extra: {...},
//            ref }
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// HOT lead (2026-10-29): address + (photos or a detailed request) + wants it soon.
// Returns the list of reasons, or null when the lead is not hot.
// ---------------------------------------------------------------------------
const URGENT_RE = /\b(asap|a\.s\.a\.p|urgent|urgently|emergency|today|tonight|tomorrow|this week|right away|immediately|leak|leaking|leaks|flood|flooded|flooding|burst|no heat|no hot water|water in (the |my )?basement|fallen|storm damage)\b/i;
function hotReasons(lead) {
  const extra = lead.extra || {};
  const text = [lead.message, ...Object.values(extra)].filter(Boolean).join(' ');
  const hasAddress = !!(lead.address && String(lead.address).trim().length >= 6);
  const hasPhotos = Object.entries(extra).some(([k, v]) => /photo|mms|video/i.test(k) && v && String(v).trim());
  const words = String(lead.message || '').trim().split(/\s+/).filter(Boolean).length;
  const urgent = URGENT_RE.test(text);
  if (!hasAddress || !urgent || !(hasPhotos || words >= 15)) return null;
  return ['address', hasPhotos ? 'photos' : 'detailed request', 'wants it soon'];
}

function buildPayload(lead, site) {
  const lines = [];
  const hot = hotReasons(lead);
  if (hot) lines.push(`*** HOT LEAD: ${hot.join(', ')} ***`);
  lines.push(`[WeProvideLeads] ${site.label} — ${lead.source}`);
  lines.push(`Trade: ${site.trade}`);
  if (lead.message) lines.push('', String(lead.message).trim());
  const extra = lead.extra || {};
  const extraLines = Object.entries(extra)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .map(([k, v]) => `${k}: ${String(v).trim()}`);
  if (extraLines.length) lines.push('', ...extraLines);
  lines.push('', `Source site: https://${site.domain || site.key}`);

  const body = {
    message: clip(lines.join('\n'), 2000),
    external_ref: clip(lead.ref, 255),
  };
  if (lead.name && String(lead.name).trim()) body.name = clip(String(lead.name).trim(), 255);
  if (lead.email && /\S+@\S+\.\S+/.test(lead.email)) body.email = clip(String(lead.email).trim(), 255);
  if (lead.phone && digits(lead.phone).length >= 10) body.phone = normalisePhone(lead.phone);
  if (lead.address && String(lead.address).trim()) body.address = clip(String(lead.address).trim(), 1000);
  return body;
}

// Meinhaus prepends "+1" to whatever digits it receives (test lead #1232 came back
// as "+115199425698" when we sent "+15199425698"), so send the bare 10-digit
// national number for NA and let their side add the country code.
function normalisePhone(p) {
  const d = digits(p);
  if (d.length === 10) return d;
  if (d.length === 11 && d.startsWith('1')) return d.slice(1);
  return String(p).trim(); // anything odd: pass through, Meinhaus normalises
}

// ---------------------------------------------------------------------------
// POST with retry. Returns { ok, status, json, attempts, skipped? }
// ---------------------------------------------------------------------------
async function pushLead(lead, opts = {}) {
  const token = opts.token || process.env.MEINHAUS_API_TOKEN;
  const site = siteFor(lead.site);
  if (!site) return { ok: false, skipped: 'site-not-mapped', site: lead.site };
  if (!site.enabled && !opts.force) return { ok: false, skipped: 'site-disabled', site: site.key };
  if (!token) return { ok: false, skipped: 'no-token' };

  if (isBlockedSpammer(lead)) return { ok: false, skipped: 'blocked-spammer' };
  const body = buildPayload(lead, site);
  if (!body.email && !body.phone) return { ok: false, skipped: 'no-email-or-phone', body };
  if (body.phone && !isCanadianPhone(body.phone)) return { ok: false, skipped: 'non-canadian-phone', body };
  if (body.phone) {
    const fake = fakePhoneReason(body.phone);
    if (fake) return { ok: false, skipped: fake, body };
  }
  if (!body.phone) {
    const r = junkEmailReason(body.email, lead);
    if (r) return { ok: false, skipped: r, body };
  }
  if (opts.dryRun) return { ok: true, dryRun: true, body };

  const maxAttempts = opts.maxAttempts || 3;
  // 2026-11-26: hard time budget. Netlify kills a function at 10s and answers the form hook with 502; enough of
  // those and Netlify silently DISABLES the hook. Keep all attempts + backoff inside ~6.5s so the handler always
  // gets to record, audit-email Mark, and return 200.
  const started = Date.now(); const BUDGET = opts.budgetMs || 6500;
  let last = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const left = BUDGET - (Date.now() - started);
    if (left < 600) { last = last || { ok: false, status: 0, error: 'time budget exhausted', attempts: attempt - 1, body }; break; }
    const ac = new AbortController(); const tmr = setTimeout(() => ac.abort(), Math.min(3000, left));
    try {
      const res = await fetch(MEINHAUS_ENDPOINT, {
        signal: ac.signal,
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      const text = await res.text();
      let json = null; try { json = JSON.parse(text); } catch (_) { json = { raw: text.slice(0, 500) }; }
      last = { ok: res.ok, status: res.status, json, attempts: attempt, body };
      if (res.ok) return last;
      // 401/403/422 are permanent — don't hammer the endpoint
      if ([400, 401, 403, 422].includes(res.status)) return last;
      // 429 / 5xx -> back off and retry
    } catch (e) {
      last = { ok: false, status: 0, error: e.name === 'AbortError' ? 'timeout' : e.message, attempts: attempt, body };
    } finally { clearTimeout(tmr); }
    if (attempt < maxAttempts) await new Promise(r => setTimeout(r, Math.min(1000 * attempt, Math.max(0, BUDGET - (Date.now() - started) - 600))));
  }
  return last;
}

// ---------------------------------------------------------------------------
// Optional audit email to Mark via Resend so every push is searchable in Gmail
// ("Meinhaus lead #1234"). Silent no-op if no Resend key on the site.
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// A caller who leaves a voicemail and then texts the details hits the same
// external_ref, so Meinhaus returns the ORIGINAL lead (isNewLead:false) and the
// richer second payload is discarded. Their API is POST-only, so the record
// cannot be updated. Instead, mail the extra detail to them tied to the lead id.
// Deliberately NOT pushed as a second lead: one lead per caller is what keeps
// the billing count defensible.
// ---------------------------------------------------------------------------
async function dupDetailEmail(lead, result) {
  const to = (process.env.MAIL_MEINHAUS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!to.length) return;                                   // unset = feature off
  const key = process.env.RESEND_API_KEY || process.env.weprovideleadsnetlify;
  if (!key) return;
  if (!result || !result.ok || !result.json || !result.json.lead) return;
  if (result.json.isNewLead !== false) return;              // only on duplicates
  const body = result.body || {};
  if (!body.name && !body.address) return;                  // nothing new to add

  const id = result.json.lead.id;
  const site = siteFor(lead.site) || { label: lead.site };
  const from = process.env.MAIL_FROM || 'WeProvideLeads <hello@weprovideleads.com>';
  const cc = (process.env.MAIL_INTERNAL || '').split(',').map(s => s.trim()).filter(Boolean);
  const rows = [['Name', body.name], ['Phone', body.phone], ['Email', body.email], ['Address', body.address]]
    .filter(([, v]) => v);
  const html = '<div style="font-family:sans-serif">' +
    '<h3>More detail for lead #' + id + ' — ' + escapeHtml(site.label) + '</h3>' +
    '<p>This customer came back with more information. It is the <b>same lead #' + id +
    '</b>, not a new one, and it is not counted or billed again.</p>' +
    '<table cellpadding="4">' +
    rows.map(([k, v]) => '<tr><td><b>' + k + '</b></td><td>' + escapeHtml(String(v)) + '</td></tr>').join('') +
    '</table>' +
    '<pre style="background:#f5f5f5;padding:10px;border-radius:6px;white-space:pre-wrap">' +
    escapeHtml(body.message || '') + '</pre></div>';
  const payload = { from, to, subject: 'More detail for Meinhaus lead #' + id + ' — ' + site.label + ' — ' + (body.name || body.phone), html };
  if (cc.length) payload.cc = cc;
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (e) { console.log('meinhaus dup-detail email failed', e.message); }
}

async function auditEmail(lead, result) {
  await dupDetailEmail(lead, result);
  const key = process.env.RESEND_API_KEY || process.env.weprovideleadsnetlify;
  if (!key) return;
  const to = (process.env.MAIL_INTERNAL || 'mark@weprovideleads.com').split(',').map(s => s.trim()).filter(Boolean);
  const from = process.env.MAIL_FROM || 'WeProvideLeads <hello@weprovideleads.com>';
  const site = siteFor(lead.site) || { label: lead.site };
  let subject, status;
  if (result.ok && result.json && result.json.lead) {
    const id = result.json.lead.id;
    const dup = result.json.isNewLead === false ? ' (duplicate — already existed)' : '';
    subject = `Meinhaus ✓ lead #${id} — ${site.label} — ${lead.name || lead.phone || lead.email}${dup}`;
    status = `Pushed to Meinhaus. Lead ID <b>#${id}</b>${dup}. Ref: <code>${result.body.external_ref}</code>`;
  } else if (result.skipped) {
    return; // nothing sent, nothing to audit
  } else {
    subject = `Meinhaus ✗ FAILED — ${site.label} — ${lead.name || lead.phone || lead.email} (HTTP ${result.status || 'ERR'})`;
    status = `<b style="color:#b00">Push FAILED</b> after ${result.attempts} attempt(s). HTTP ${result.status}. ` +
             `<pre>${escapeHtml(JSON.stringify(result.json || result.error, null, 2))}</pre>` +
             `Forward this lead to admin@meinhaus.ca manually.`;
  }
  const html = `<div style="font-family:sans-serif"><h3>${escapeHtml(site.label)} → Meinhaus</h3><p>${status}</p>` +
    `<pre style="background:#f5f5f5;padding:10px;border-radius:6px">${escapeHtml(JSON.stringify(result.body, null, 2))}</pre></div>`;
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, html }),
    });
  } catch (e) { console.log('meinhaus audit email failed', e.message); }
}

// Trade paused by Meinhaus (2026-10-29): the lead is NOT sent; Mark gets all of it.
async function pausedEmail(lead, site) {
  const key = process.env.RESEND_API_KEY || process.env.weprovideleadsnetlify;
  if (!key) return;
  const to = (process.env.MAIL_INTERNAL || 'mark@weprovideleads.com').split(',').map(s => s.trim()).filter(Boolean);
  const from = process.env.MAIL_FROM || 'WeProvideLeads <hello@weprovideleads.com>';
  const rows = [['Name', lead.name], ['Phone', lead.phone], ['Email', lead.email], ['Address', lead.address], ['Source', lead.source], ['Message', lead.message]]
    .concat(Object.entries(lead.extra || {}))
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
    .map(([k, v]) => `<tr><td style="padding:3px 10px 3px 0;color:#555">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('');
  const html = `<div style="font-family:sans-serif"><h3>${escapeHtml(site.label)}: not sent to Meinhaus</h3>` +
    `<p>Meinhaus has <b>${escapeHtml(site.trade)}</b> paused, so this lead came to you instead. Sell it elsewhere or forward it by hand.</p><table>${rows}</table></div>`;
  try {
    await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject: `Paused trade, not sent to Meinhaus: ${site.label} — ${lead.name || lead.phone || lead.email}`, html }) });
  } catch (e) { console.log('paused email failed', e.message); }
}

function escapeHtml(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

module.exports = {
  junkEmailReason, fakePhoneReason, SITES, siteFor, buildPayload, hotReasons, pushLead, auditEmail, dupDetailEmail, pausedEmail, slug, digits, isCanadianPhone, isBlockedSpammer, MEINHAUS_ENDPOINT };
