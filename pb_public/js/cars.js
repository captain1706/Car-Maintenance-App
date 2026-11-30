// Car definitions: maintenance schedules, labels, colors and default notes.
// The PocketBase car_cars collection stores only the changing data (odometer,
// notes); everything here ships with the app.

export const CARS = {
  jetta: {
    id: "cjetta000000001", // fixed record id, seeded by the migration
    name: "2022 VW Jetta SE 1.5T", title: "Jetta SE 1.5T", short: "Jetta",
    note: "", link: null,
    light: {hbg:"#1B4D3E", hon:"#FFFFFF", accent:"#1B4D3E", accent2:"#2B6B58", tint:"rgba(27,77,62,.12)", onaccent:"#FFFFFF", segbg:"rgba(255,255,255,.16)", segact:"#FFFFFF", segtx:"#1B4D3E"},
    dark:  {hbg:"#000000", hon:"#E6F4EC", accent:"#5FD3A0", accent2:"#8BE3BC", tint:"rgba(95,211,160,.16)", onaccent:"#00150C", segbg:"#141517", segact:"#25282B", segtx:"#5FD3A0"},
    items: [
      {name:"Engine Oil & Filter Change", cat:"Engine", mi:10000, mo:6, who:"DIY", note:"VW 508 00, 0W-20. VW says 12 mo / 10,000 mi; set to 6 mo to match your FCP Euro kit plan."},
      {name:"Tire Rotation", cat:"Tires", mi:10000, mo:12, who:"DIY", note:"Pair with oil change."},
      {name:"Brake Pad & Rotor Inspection", cat:"Brakes", mi:10000, mo:12, who:"DIY", note:"Visual through wheel spokes."},
      {name:"Wiper Blade Replacement", cat:"Exterior", mi:null, mo:12, who:"DIY", note:"As-needed, annual default."},
      {name:"Battery Load Test", cat:"Electrical", mi:20000, mo:24, who:"DIY", note:"Free at most auto parts stores."},
      {name:"Cabin / Pollen Filter Replacement", cat:"Filters", mi:20000, mo:24, who:"DIY", note:"Behind glovebox."},
      {name:"Coolant Level & Condition Check", cat:"Fluids", mi:20000, mo:24, who:"DIY", note:"Visual check."},
      {name:"Tire Pressure Sensor (TPMS) & Balance Check", cat:"Tires", mi:20000, mo:24, who:"Shop", note:"Needs shop equipment."},
      {name:"Sunroof Function Check & Track Lubrication", cat:"Sunroof", mi:null, mo:12, who:"DIY", note:"VW-approved rail lube."},
      {name:"Sunroof Drain Tube Clearing", cat:"Sunroof", mi:null, mo:6, who:"DIY", note:"Clear all 4 corner drains."},
      {name:"Engine Air Filter Replacement", cat:"Filters", mi:60000, mo:72, who:"DIY", note:"VW's official long interval."},
      {name:"Accessory/Serpentine Belt Inspection", cat:"Engine", mi:30000, mo:36, who:"Shop", note:"Condition-based replacement."},
      {name:"PCV & EVAP Line Inspection", cat:"Engine", mi:30000, mo:36, who:"Shop", note:"Part of standard visit."},
      {name:"Spark Plug Replacement", cat:"Engine", mi:40000, mo:48, who:"Shop", note:"Tight turbo access & torque spec."},
      {name:"Brake Fluid Flush", cat:"Brakes", mi:null, mo:24, who:"Shop", note:"First due at 3yr, then every 2yr."},
      {name:"Transmission Fluid Service (preventive)", cat:"Drivetrain", mi:60000, mo:72, who:"Shop", note:"Preventive, long-term ownership."},
      {name:"Suspension & Steering Inspection", cat:"Suspension", mi:60000, mo:72, who:"Shop", note:"Ball joints, tie rods, bushings."},
      {name:"Wheel Alignment Check", cat:"Tires", mi:20000, mo:24, who:"Shop", note:"Also after any pulling/uneven wear."},
      {name:"Intake Valve Carbon Buildup Check (borescope)", cat:"Engine", mi:60000, mo:72, who:"Shop", note:"DI engine, diagnostic only."},
      {name:"Timing Chain Noise Check", cat:"Engine", mi:60000, mo:72, who:"Shop", note:"Lifetime chain, listen for rattle."}
    ],
    defaultNotes:
"Oil: VW 508 00, 0W-20 (Castrol kit from FCP Euro).\n" +
"Oil filter cap socket: 32 mm or 36 mm - measure across the flats before buying.\n" +
"Torque (from memory, verify in manual): drain plug ~30 N·m, filter cap ~20-25 N·m, wheel bolts ~120 N·m (17 mm).\n" +
"Years 3-4 were serviced by an independent shop (not entered here yet)."
  },
  rav4: {
    id: "crav40000000001",
    name: "2022 Toyota RAV4 Hybrid XLE Premium", title: "RAV4 Hybrid XLE", short: "RAV4",
    light: {hbg:"#F8C8D8", hon:"#4A1530", accent:"#B03060", accent2:"#C9507C", tint:"rgba(176,48,96,.12)", onaccent:"#FFFFFF", segbg:"rgba(74,21,48,.12)", segact:"#FFFFFF", segtx:"#B03060"},
    dark:  {hbg:"#000000", hon:"#FFE3EC", accent:"#FF8FB1", accent2:"#FFB3CB", tint:"rgba(255,143,177,.16)", onaccent:"#2A0A16", segbg:"#141517", segact:"#2A1A21", segtx:"#FF8FB1"},
    link: {text:"Toyota's official 2022 RAV4 Hybrid Warranty & Maintenance Guide (PDF)", href:"https://www.toyota.com/content/dam/toyota/brochures/pdf/2022/T-MMS-22RAV4HV.pdf"},
    note: "These intervals are compiled from Toyota-style guidance and public sources, which disagree on a few items (cabin filter, spark plugs, brake fluid). Check them against the official guide:",
    items: [
      {name:"Engine Oil & Filter Change", cat:"Engine", mi:10000, mo:12, who:"DIY", note:"0W-16, cartridge filter. Toyota hybrid: 10,000 mi / 12 mo."},
      {name:"Tire Rotation", cat:"Tires", mi:5000, mo:6, who:"DIY", note:"Toyota: every 5,000 mi."},
      {name:"Brake Pad & Rotor Inspection", cat:"Brakes", mi:10000, mo:12, who:"DIY", note:"Visual. Regenerative braking = long pad life."},
      {name:"Wiper Blade Replacement", cat:"Exterior", mi:null, mo:12, who:"DIY", note:"As-needed, annual default."},
      {name:"Cabin Air Filter Replacement", cat:"Filters", mi:15000, mo:18, who:"DIY", note:"Sources range 10k-30k mi. Verify in guide."},
      {name:"Engine Air Filter Replacement", cat:"Filters", mi:30000, mo:36, who:"DIY", note:"Toyota major inspection."},
      {name:"Hybrid Battery Cooling Intake Filter Check", cat:"Filters", mi:30000, mo:36, who:"DIY", note:"A clogged filter can trigger a battery cooling warning. Check location in manual."},
      {name:"12V Battery Test", cat:"Electrical", mi:null, mo:24, who:"DIY", note:"Free at most auto parts stores."},
      {name:"Coolant Level Check (engine + inverter)", cat:"Fluids", mi:15000, mo:18, who:"DIY", note:"Visual. Never open reservoir caps when hot."},
      {name:"Suspension, Steering & Exhaust Inspection", cat:"Suspension", mi:15000, mo:18, who:"Shop", note:"Toyota 15,000 mi inspection."},
      {name:"Brake Fluid Flush", cat:"Brakes", mi:null, mo:36, who:"Shop", note:"Toyota inspects; replacing every 2-3 years is common."},
      {name:"Transaxle (eCVT) Fluid Service", cat:"Drivetrain", mi:60000, mo:72, who:"Shop", note:"Toyota lists heavy-use only; many shops suggest 30-60k."},
      {name:"Engine & Inverter Coolant Replacement", cat:"Fluids", mi:100000, mo:120, who:"Shop", note:"Toyota Super Long Life Coolant, first at ~100k mi."},
      {name:"Spark Plug Replacement", cat:"Engine", mi:120000, mo:120, who:"Shop", note:"Iridium. Sources vary 60k-120k; verify."}
    ],
    defaultNotes:
"Oil: 0W-16, cartridge-style filter.\n" +
"Drain plug: 14 mm. Filter cap: 64.5 mm, 14-flute.\n" +
"Torque (from memory, verify in manual): drain plug ~37-40 N·m, wheel nuts ~103 N·m (21 mm deep socket).\n" +
"Lesson from 11/29/2026: remove the oil filter first, then the drain plug."
  }
};

export const CAR_KEYS = Object.keys(CARS);
