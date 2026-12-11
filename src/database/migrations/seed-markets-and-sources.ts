const postgres = require("postgres");
import * as dotenv from "dotenv";
import * as fs from "fs";
import * as path from "path";

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is not set in environment.");
  process.exit(1);
}

const sql = postgres(connectionString, { ssl: "require", max: 1 });

const PRICE_SOURCES = [
  {
    name: "CBSL Daily Price Report",
    country: "Sri Lanka",
    baseUrl: "https://www.cbsl.gov.lk/en/statistics/economic-indicators/price-report",
    type: "pdf_report",
    channel: "official_market",
    notes: "Central Bank of Sri Lanka daily wholesale & retail prices across Pettah, Dambulla, Narahenpita, Marandagahamula, Peliyagoda, Negombo.",
  },
  {
    name: "HARTI Daily Wholesale",
    country: "Sri Lanka",
    baseUrl: "https://www.harti.gov.lk/daily-price.php",
    type: "pdf_report",
    channel: "economic_centre",
    notes: "Hector Kobbekaduwa Agrarian Research and Training Institute daily wholesale min-max price ranges across 12 DECs/hubs.",
  },
  {
    name: "DCS Colombo Weekly Retail",
    country: "Sri Lanka",
    baseUrl: "https://www.statistics.gov.lk/DashBoard/Prices/Prices_Data.php",
    type: "json_feed",
    channel: "official_market",
    notes: "Department of Census and Statistics weekly Colombo District open-market retail prices (122 items across 10 municipal markets).",
  },
  {
    name: "Dambulla DEC",
    country: "Sri Lanka",
    baseUrl: "https://dambulladec.com/",
    type: "json_feed",
    channel: "economic_centre",
    notes: "Dambulla Dedicated Economic Centre daily wholesale price ranges (96 produce items).",
  },
  {
    name: "DEA Export Spices",
    country: "Sri Lanka",
    baseUrl: "https://topgoviya.lk/dea_ticker_data.json",
    type: "json_feed",
    channel: "farm_gate",
    notes: "Department of Export Agriculture national average farm-gate spice prices.",
  },
  {
    name: "WFP HDX Sri Lanka",
    country: "Sri Lanka",
    baseUrl: "https://data.humdata.org/dataset/wfp-food-prices-for-sri-lanka",
    type: "csv_feed",
    channel: "official_market",
    notes: "World Food Programme historical monthly food price dataset across 44 Sri Lankan markets (2004–present).",
  },
  {
    name: "FoodRepo Community Pola",
    country: "Sri Lanka",
    baseUrl: "https://food.seyone.dev/prices",
    type: "crowd",
    channel: "sunday_pola",
    notes: "Field-verified and community-submitted weekly Sunday Pola prices across Sri Lanka.",
  },
];

const CORE_MARKETS = [
  // Official DECs & Wholesale Hubs
  { slug: "pettah", name: "Pettah Market", localNames: { si: "පිටකොටුව", ta: "புறக்கோட்டை" }, marketType: "wholesale_hub", district: "Colombo", province: "Western", city: "Colombo", lat: 6.9355, lng: 79.85, days: ["MON","TUE","WED","THU","FRI","SAT"], hours: "04:00-18:00" },
  { slug: "peliyagoda-manning", name: "Peliyagoda Manning Market", localNames: { si: "පෑලියගොඩ මැනිං වෙළඳපොළ", ta: "பெலியகொட மனிங் சந்தை" }, marketType: "economic_centre", district: "Gampaha", province: "Western", city: "Peliyagoda", lat: 6.9614, lng: 79.8837, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "04:00-16:00" },
  { slug: "peliyagoda-fish", name: "Peliyagoda Central Fish Market", localNames: { si: "පෑලියගොඩ මත්ස්‍ය වෙළඳපොළ", ta: "பெலியகொட மீன் சந்தை" }, marketType: "wholesale_hub", district: "Gampaha", province: "Western", city: "Peliyagoda", lat: 6.9587, lng: 79.8806, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "02:00-14:00" },
  { slug: "dambulla-dec", name: "Dambulla Dedicated Economic Centre", localNames: { si: "දඹුල්ල ආර්ථික මධ්‍යස්ථානය", ta: "தம்புள்ளை பொருளாதார மத்திய நிலையம்" }, marketType: "economic_centre", district: "Matale", province: "Central", city: "Dambulla", lat: 7.8742, lng: 80.6511, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "00:00-23:59" },
  { slug: "narahenpita-dec", name: "Narahenpita Economic Centre", localNames: { si: "නාරාහේන්පිට ආර්ථික මධ්‍යස්ථානය", ta: "நாரஹேன்பிட்ட பொருளாதார நிலையம்" }, marketType: "economic_centre", district: "Colombo", province: "Western", city: "Colombo", lat: 6.8919, lng: 79.8768, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "06:00-20:00" },
  { slug: "marandagahamula", name: "Marandagahamula Rice Market", localNames: { si: "මරඳගහමුල සහල් වෙළඳපොළ", ta: "மரந்தகஹமுல அரிசி சந்தை" }, marketType: "wholesale_hub", district: "Gampaha", province: "Western", city: "Marandagahamula", lat: 7.2345, lng: 80.0049, days: ["MON","TUE","WED","THU","FRI","SAT"], hours: "06:00-18:00" },
  { slug: "negombo-fish", name: "Negombo Fish Market (Lellama)", localNames: { si: "මීගමුව ලෙල්ලම", ta: "நீர்கொழும்பு மீன் சந்தை" }, marketType: "wholesale_hub", district: "Gampaha", province: "Western", city: "Negombo", lat: 7.2063, lng: 79.8298, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "04:00-13:00" },
  { slug: "meegoda-dec", name: "Meegoda Economic Centre", localNames: { si: "මීගොඩ ආර්ථික මධ්‍යස්ථානය", ta: "மீகொட பொருளாதார நிலையம்" }, marketType: "economic_centre", district: "Colombo", province: "Western", city: "Meegoda", lat: 6.8435, lng: 80.0566, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "18:00-08:00" },
  { slug: "keppetipola-dec", name: "Keppetipola Economic Centre", localNames: { si: "කැප්පෙටිපොල ආර්ථික මධ්‍යස්ථානය", ta: "கெப்பெட்டிபொல பொருளாதார நிலையம்" }, marketType: "economic_centre", district: "Badulla", province: "Uva", city: "Keppetipola", lat: 6.8976, lng: 80.8691, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "06:00-18:00" },
  { slug: "nuwara-eliya-dec", name: "Nuwara Eliya Economic Centre", localNames: { si: "නුවරඑළිය ආර්ථික මධ්‍යස්ථානය", ta: "நுவரெலியா பொருளாதார நிலையம்" }, marketType: "economic_centre", district: "Nuwara Eliya", province: "Central", city: "Nuwara Eliya", lat: 6.9708, lng: 80.7829, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "06:00-18:00" },
  { slug: "veyangoda-dec", name: "Veyangoda Economic Centre", localNames: { si: "වේයන්ගොඩ ආර්ථික මධ්‍යස්ථානය", ta: "வேயங்கொடை பொருளாதார நிலையம்" }, marketType: "economic_centre", district: "Gampaha", province: "Western", city: "Veyangoda", lat: 7.1574, lng: 80.0596, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "18:00-08:00" },
  { slug: "thambuththegama-dec", name: "Thambuththegama Economic Centre", localNames: { si: "තඹුත්තේගම ආර්ථික මධ්‍යස්ථානය", ta: "தம்புத்தேகம பொருளாதார நிலையம்" }, marketType: "economic_centre", district: "Anuradhapura", province: "North Central", city: "Thambuththegama", lat: 8.1516, lng: 80.2966, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "06:00-18:00" },
  { slug: "kandy-market", name: "Kandy Central Market", localNames: { si: "මහනුවර මධ්‍යම වෙළඳපොළ", ta: "கண்டி மத்திய சந்தை" }, marketType: "wholesale_hub", district: "Kandy", province: "Central", city: "Kandy", lat: 7.2914, lng: 80.635, days: ["MON","TUE","WED","THU","FRI","SAT"], hours: "06:00-18:00" },
  { slug: "bandarawela-market", name: "Bandarawela Wholesale Market", localNames: { si: "බණ්ඩාරවෙල වෙළඳපොළ", ta: "பண்டாரவளை சந்தை" }, marketType: "wholesale_hub", district: "Badulla", province: "Uva", city: "Bandarawela", lat: 6.8301, lng: 80.985, days: ["MON","TUE","WED","THU","FRI","SAT"], hours: "06:00-17:00" },
  { slug: "norochchole-market", name: "Norochchole Wholesale Market", localNames: { si: "නොරොච්චෝල වෙළඳපොළ", ta: "நுரைச்சோலை சந்தை" }, marketType: "wholesale_hub", district: "Puttalam", province: "North Western", city: "Norochchole", lat: 8.0177, lng: 79.7269, days: ["MON","TUE","WED","THU","FRI","SAT"], hours: "06:00-16:00" },
  { slug: "ratmalana-dec", name: "Ratmalana Economic Centre", localNames: { si: "රත්මලාන ආර්ථික මධ්‍යස්ථානය", ta: "இரத்மலானை பொருளாதார நிலையம்" }, marketType: "economic_centre", district: "Colombo", province: "Western", city: "Ratmalana", lat: 6.8199, lng: 79.8806, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "06:00-20:00" },

  // Aggregates / Farm-Gate
  { slug: "colombo-district-dcs", name: "Colombo District Open Markets (DCS Avg)", localNames: { si: "කොළඹ දිස්ත්‍රික් විවෘත වෙළඳපොළ", ta: "கொழும்பு மாவட்ட திறந்த சந்தைகள்" }, marketType: "regional_aggregate", district: "Colombo", province: "Western", city: "Colombo", lat: 6.9271, lng: 79.8612, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "06:00-18:00" },
  { slug: "sri-lanka-farm-gate", name: "Sri Lanka National Farm-Gate (DEA)", localNames: { si: "ජාතික ගොවිපල මිල", ta: "தேசிய பண்ணை விலை" }, marketType: "farm_gate", district: null, province: null, city: null, lat: 7.8731, lng: 80.7718, days: ["MON","TUE","WED","THU","FRI"], hours: null },

  // Key Colombo Sunday Polas & Municipal Markets
  { slug: "nawala-sunday-pola", name: "Nawala Sunday Pola", localNames: { si: "නාවල ඉරිදා පොළ", ta: "நாவல ஞாயிறு சந்தை" }, marketType: "sunday_pola", district: "Colombo", province: "Western", city: "Nawala", lat: 6.8965, lng: 79.8886, days: ["SUN"], hours: "06:00-13:00" },
  { slug: "kirulapone-pola", name: "Kirulapone Pola & Market", localNames: { si: "කිරුළපන පොළ", ta: "கிருலப்பனை சந்தை" }, marketType: "sunday_pola", district: "Colombo", province: "Western", city: "Kirulapone", lat: 6.8794, lng: 79.8781, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "06:00-14:00" },
  { slug: "maharagama-pola", name: "Maharagama Pola", localNames: { si: "මහරගම පොළ", ta: "மஹரகம சந்தை" }, marketType: "sunday_pola", district: "Colombo", province: "Western", city: "Maharagama", lat: 6.848, lng: 79.9265, days: ["SUN","WED"], hours: "06:00-14:00" },
  { slug: "battaramulla-pola", name: "Battaramulla Sunday Pola", localNames: { si: "බත්තරමුල්ල ඉරිදා පොළ", ta: "பத்தரமுல்லை ஞாயிறு சந்தை" }, marketType: "sunday_pola", district: "Colombo", province: "Western", city: "Battaramulla", lat: 6.898, lng: 79.9182, days: ["SUN"], hours: "06:00-13:00" },
  { slug: "nugegoda-pola", name: "Nugegoda Supermarket & Pola", localNames: { si: "නුගේගොඩ පොළ", ta: "நுகேகொடை சந்தை" }, marketType: "sunday_pola", district: "Colombo", province: "Western", city: "Nugegoda", lat: 6.8649, lng: 79.8997, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "06:00-18:00" },
  { slug: "wellawatta-market", name: "Wellawatta Public Market", localNames: { si: "වැල්ලවත්ත පොළ", ta: "வெள்ளவத்தை சந்தை" }, marketType: "municipal_market", district: "Colombo", province: "Western", city: "Wellawatta", lat: 6.8741, lng: 79.8608, days: ["MON","TUE","WED","THU","FRI","SAT","SUN"], hours: "06:00-18:00" },
  { slug: "dehiwala-pola", name: "Dehiwala Pola", localNames: { si: "දෙහිවල පොළ", ta: "தெஹிவளை சந்தை" }, marketType: "sunday_pola", district: "Colombo", province: "Western", city: "Dehiwala", lat: 6.8511, lng: 79.8659, days: ["SUN","WED"], hours: "06:00-13:00" },
  { slug: "kottawa-pola", name: "Kottawa Sunday Pola", localNames: { si: "කොට්ටාව ඉරිදා පොළ", ta: "கொட்டாவை ஞாயிறு சந்தை" }, marketType: "sunday_pola", district: "Colombo", province: "Western", city: "Kottawa", lat: 6.8412, lng: 79.9654, days: ["SUN"], hours: "06:00-13:00" },
  { slug: "thalawathugoda-pola", name: "Thalawathugoda Sunday Pola", localNames: { si: "තලවතුගොඩ ඉරිදා පොළ", ta: "தலவத்துகொடை ஞாயிறு சந்தை" }, marketType: "sunday_pola", district: "Colombo", province: "Western", city: "Thalawathugoda", lat: 6.8756, lng: 79.9367, days: ["SUN"], hours: "06:00-13:00" },
  { slug: "mount-lavinia-pola", name: "Mount Lavinia Pola", localNames: { si: "ගල්කිස්ස පොළ", ta: "கல்கிசை சந்தை" }, marketType: "sunday_pola", district: "Colombo", province: "Western", city: "Mount Lavinia", lat: 6.8301, lng: 79.8638, days: ["SUN"], hours: "06:00-13:00" },
];

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === ",") { out.push(cur); cur = ""; }
      else cur += ch;
    }
  }
  out.push(cur);
  return out;
}

async function seed() {
  try {
    // 1. Seed price_sources
    for (const s of PRICE_SOURCES) {
      await sql`
        INSERT INTO foodrepo.price_sources (name, country, base_url, type, channel, notes, updated_at)
        VALUES (${s.name}, ${s.country}, ${s.baseUrl}, ${s.type}::foodrepo.source_type, ${s.channel}::foodrepo.price_channel, ${s.notes}, NOW())
        ON CONFLICT (name) DO UPDATE SET
          base_url = EXCLUDED.base_url,
          type = EXCLUDED.type,
          channel = EXCLUDED.channel,
          notes = EXCLUDED.notes,
          updated_at = NOW()
      `;
    }
    console.log(`Seeded ${PRICE_SOURCES.length} market/pola price_sources.`);

    // 2. Seed core markets
    for (const m of CORE_MARKETS) {
      await sql`
        INSERT INTO foodrepo.markets (
          slug, name, local_names, market_type, district, province, city,
          latitude, longitude, operating_days, operating_hours, updated_at
        ) VALUES (
          ${m.slug}, ${m.name}, ${sql.json(m.localNames)}, ${m.marketType}::foodrepo.market_type,
          ${m.district}, ${m.province}, ${m.city}, ${m.lat}, ${m.lng},
          ${m.days}, ${m.hours}, NOW()
        )
        ON CONFLICT (slug) DO UPDATE SET
          name = EXCLUDED.name,
          local_names = EXCLUDED.local_names,
          market_type = EXCLUDED.market_type,
          district = EXCLUDED.district,
          province = EXCLUDED.province,
          city = EXCLUDED.city,
          latitude = COALESCE(EXCLUDED.latitude, foodrepo.markets.latitude),
          longitude = COALESCE(EXCLUDED.longitude, foodrepo.markets.longitude),
          operating_days = EXCLUDED.operating_days,
          operating_hours = EXCLUDED.operating_hours,
          updated_at = NOW()
      `;
    }
    console.log(`Seeded ${CORE_MARKETS.length} core Sri Lankan markets & Sunday Polas.`);

    // 3. Seed regional WFP markets if wfp_markets_lka.csv is present
    const wfpMarketsPath =
      "C:\\Users\\SGSey\\.gemini\\antigravity\\brain\\c0e0195e-e8c8-43af-86ef-3493dd89fcb6\\scratch\\scraped\\wfp_markets_lka.csv";
    if (fs.existsSync(wfpMarketsPath)) {
      const lines = fs.readFileSync(wfpMarketsPath, "utf8").trim().split(/\r?\n/);
      const hdr = parseCsvLine(lines[0]);
      const iName = hdr.indexOf("market");
      const iProv = hdr.indexOf("admin1");
      const iDist = hdr.indexOf("admin2");
      const iLat = hdr.indexOf("latitude");
      const iLng = hdr.indexOf("longitude");

      let wfpCount = 0;
      for (let i = 1; i < lines.length; i++) {
        if (lines[i].startsWith("#")) continue;
        const cols = parseCsvLine(lines[i]);
        const name = (cols[iName] || "").trim();
        if (!name) continue;
        const slug = `wfp-${slugify(name)}`;
        const prov = cols[iProv] || null;
        const dist = cols[iDist] || null;
        const lat = Number(cols[iLat]) || null;
        const lng = Number(cols[iLng]) || null;
        const mType = name.toLowerCase().includes("dec") || name.toLowerCase().includes("centre")
          ? "economic_centre"
          : name.toLowerCase().includes("average")
            ? "regional_aggregate"
            : "municipal_market";
        await sql`
          INSERT INTO foodrepo.markets (
            slug, name, market_type, district, province, city, latitude, longitude, metadata, updated_at
          ) VALUES (
            ${slug}, ${name}, ${mType}::foodrepo.market_type, ${dist}, ${prov}, ${name},
            ${lat}, ${lng}, ${sql.json({ wfpMarketName: name })}, NOW()
          )
          ON CONFLICT (slug) DO UPDATE SET
            latitude = COALESCE(EXCLUDED.latitude, foodrepo.markets.latitude),
            longitude = COALESCE(EXCLUDED.longitude, foodrepo.markets.longitude),
            updated_at = NOW()
        `;
        wfpCount++;
      }
      console.log(`Seeded ${wfpCount} WFP regional Sri Lankan markets.`);
    }

    const [{ cnt: totalMkts }] = await sql`SELECT count(*)::int AS cnt FROM foodrepo.markets`;
    const [{ cnt: totalSrcs }] = await sql`SELECT count(*)::int AS cnt FROM foodrepo.price_sources`;
    console.log(`Totals -> markets: ${totalMkts}, price_sources: ${totalSrcs}`);
  } finally {
    await sql.end();
  }
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
