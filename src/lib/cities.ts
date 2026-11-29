// Multi-city geography for Nestly: cities, neighbourhoods, "near" destinations
// (colleges, offices, transit hubs) and metro stations.
//
// Everything here is static, general knowledge. Coordinates are APPROXIMATE
// (centre points, good to a few hundred metres) and radii are rough catchments
// used only to group listings. Nothing in this file is a rent figure: rents
// always come from live published listings.

export interface LatLng {
  lat: number;
  lng: number;
}

export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface Neighbourhood {
  /** Globally unique URL slug, e.g. "kothrud". */
  slug: string;
  name: string;
  citySlug: string;
  lat: number;
  lng: number;
  /** Approximate catchment radius used to group listings, km. */
  radiusKm: number;
  /** Short, honest 2–3 sentence description. Empty for cities not yet launched. */
  description: string;
  /** Well-known landmarks, colleges, IT parks. */
  landmarks: string[];
  /** Ids of metro stations within roughly walking/short-auto distance. */
  metro: string[];
  /** Extra spellings matched against free-text listing addresses. */
  aliases?: string[];
}

export type NearKind = "college" | "office" | "transit";

export interface NearDestination {
  /** URL slug for /near/$slug. Globally unique. */
  slug: string;
  name: string;
  shortName: string;
  kind: NearKind;
  citySlug: string;
  lat: number;
  lng: number;
  /** Neighbourhood slug the destination sits in (or closest to). */
  area: string;
  /** Default search radius for /near pages, km. */
  radiusKm: number;
  blurb: string;
}

export interface MetroStation {
  id: string;
  name: string;
  citySlug: string;
  lines: string[];
  lat: number;
  lng: number;
}

export interface City {
  slug: string;
  name: string;
  state: string;
  /** Only launched cities get public area pages and sitemap entries. */
  launched: boolean;
  centre: LatLng;
  bbox: BBox;
  /** Values that may appear in `listings.city` for this city. */
  cityAliases: string[];
  neighbourhoods: Neighbourhood[];
  near: NearDestination[];
  metro: MetroStation[];
  /** Plain-language note about the metro network, shown on area pages. */
  metroNote?: string;
}

// ---------------------------------------------------------------------------
// Pune
// ---------------------------------------------------------------------------

const PURPLE = "Purple Line (PCMC–Swargate)";
const AQUA = "Aqua Line (Vanaz–Ramwadi)";

const PUNE_METRO: MetroStation[] = [
  // Purple Line, north to south
  { id: "pcmc", name: "PCMC", lines: [PURPLE], lat: 18.629, lng: 73.8035 },
  {
    id: "sant-tukaram-nagar",
    name: "Sant Tukaram Nagar",
    lines: [PURPLE],
    lat: 18.6205,
    lng: 73.815,
  },
  { id: "bhosari", name: "Bhosari (Nashik Phata)", lines: [PURPLE], lat: 18.6105, lng: 73.8205 },
  { id: "kasarwadi", name: "Kasarwadi", lines: [PURPLE], lat: 18.602, lng: 73.8235 },
  { id: "phugewadi", name: "Phugewadi", lines: [PURPLE], lat: 18.594, lng: 73.8275 },
  { id: "dapodi", name: "Dapodi", lines: [PURPLE], lat: 18.5835, lng: 73.832 },
  { id: "bopodi", name: "Bopodi", lines: [PURPLE], lat: 18.573, lng: 73.837 },
  { id: "khadki", name: "Khadki", lines: [PURPLE], lat: 18.563, lng: 73.841 },
  { id: "range-hill", name: "Range Hill", lines: [PURPLE], lat: 18.5485, lng: 73.8435 },
  { id: "shivaji-nagar", name: "Shivaji Nagar", lines: [PURPLE], lat: 18.5315, lng: 73.8505 },
  { id: "civil-court", name: "Civil Court", lines: [PURPLE, AQUA], lat: 18.528, lng: 73.8555 },
  { id: "budhwar-peth", name: "Budhwar Peth", lines: [PURPLE], lat: 18.518, lng: 73.8565 },
  { id: "mandai", name: "Mandai", lines: [PURPLE], lat: 18.512, lng: 73.856 },
  { id: "swargate", name: "Swargate", lines: [PURPLE], lat: 18.501, lng: 73.863 },
  // Aqua Line, west to east (Civil Court above is the interchange)
  { id: "vanaz", name: "Vanaz", lines: [AQUA], lat: 18.507, lng: 73.805 },
  { id: "anand-nagar", name: "Anand Nagar", lines: [AQUA], lat: 18.508, lng: 73.8125 },
  { id: "ideal-colony", name: "Ideal Colony", lines: [AQUA], lat: 18.5085, lng: 73.82 },
  { id: "nal-stop", name: "Nal Stop", lines: [AQUA], lat: 18.51, lng: 73.83 },
  { id: "garware-college", name: "Garware College", lines: [AQUA], lat: 18.514, lng: 73.8375 },
  { id: "deccan-gymkhana", name: "Deccan Gymkhana", lines: [AQUA], lat: 18.5165, lng: 73.843 },
  {
    id: "sambhaji-udyan",
    name: "Chhatrapati Sambhaji Udyan",
    lines: [AQUA],
    lat: 18.52,
    lng: 73.847,
  },
  { id: "pmc", name: "PMC", lines: [AQUA], lat: 18.5235, lng: 73.852 },
  { id: "mangalwar-peth", name: "Mangalwar Peth", lines: [AQUA], lat: 18.5265, lng: 73.865 },
  {
    id: "pune-railway-station",
    name: "Pune Railway Station",
    lines: [AQUA],
    lat: 18.529,
    lng: 73.8735,
  },
  { id: "ruby-hall-clinic", name: "Ruby Hall Clinic", lines: [AQUA], lat: 18.533, lng: 73.8775 },
  { id: "bund-garden", name: "Bund Garden", lines: [AQUA], lat: 18.539, lng: 73.8845 },
  { id: "yerawada", name: "Yerawada", lines: [AQUA], lat: 18.548, lng: 73.892 },
  { id: "kalyani-nagar", name: "Kalyani Nagar", lines: [AQUA], lat: 18.5495, lng: 73.902 },
  { id: "ramwadi", name: "Ramwadi", lines: [AQUA], lat: 18.5545, lng: 73.911 },
].map((s) => ({ ...s, citySlug: "pune" }));

const PUNE_AREAS: Omit<Neighbourhood, "citySlug">[] = [
  {
    slug: "kothrud",
    name: "Kothrud",
    lat: 18.5074,
    lng: 73.8077,
    radiusKm: 2.5,
    description:
      "A large, established residential suburb in west Pune, popular with families and students. Karve Road and Paud Road are its main spines, and the Aqua Line metro starts here at Vanaz.",
    landmarks: ["MIT-WPU", "Karve Road", "Paud Road", "Vanaz", "Kothrud Depot"],
    metro: ["vanaz", "anand-nagar", "ideal-colony"],
  },
  {
    slug: "shivajinagar",
    name: "Shivajinagar",
    lat: 18.5314,
    lng: 73.8446,
    radiusKm: 1.8,
    description:
      "Central Pune's education and civic hub, home to COEP and close to Fergusson College and FC Road. It is well connected, with both metro lines meeting nearby at Civil Court.",
    landmarks: ["COEP Tech University", "FC Road", "JM Road", "Shivajinagar railway station"],
    metro: ["shivaji-nagar", "civil-court", "pmc"],
    aliases: ["Shivaji Nagar"],
  },
  {
    slug: "deccan-gymkhana",
    name: "Deccan Gymkhana",
    lat: 18.5167,
    lng: 73.8411,
    radiusKm: 1.5,
    description:
      "An old, central neighbourhood between FC Road and the river, known for colleges, cafés and shopping on JM Road. Rooms and shared flats here are popular with students.",
    landmarks: ["Fergusson College", "Garware College", "JM Road", "Deccan bus stand"],
    metro: ["deccan-gymkhana", "garware-college", "sambhaji-udyan"],
    aliases: ["Deccan"],
  },
  {
    slug: "erandwane",
    name: "Erandwane",
    lat: 18.5108,
    lng: 73.8318,
    radiusKm: 1.3,
    description:
      "A quiet, central residential area between Deccan and Kothrud along Karve Road. It sits on the Aqua Line, with Nal Stop and Garware College stations close by.",
    landmarks: ["Karve Road", "Law College Road", "Nal Stop"],
    metro: ["nal-stop", "garware-college"],
    aliases: ["Law College Road"],
  },
  {
    slug: "koregaon-park",
    name: "Koregaon Park",
    lat: 18.5362,
    lng: 73.894,
    radiusKm: 1.8,
    description:
      "A leafy, upmarket area in east-central Pune known for its lanes of restaurants and cafés. It is close to Bund Garden and the Pune Railway Station area.",
    landmarks: ["North Main Road", "Osho International Meditation Resort", "Bund Garden"],
    metro: ["bund-garden", "ruby-hall-clinic"],
    aliases: ["KP"],
  },
  {
    slug: "kalyani-nagar",
    name: "Kalyani Nagar",
    lat: 18.5463,
    lng: 73.9033,
    radiusKm: 1.5,
    description:
      "A residential area across the river from Koregaon Park, with apartment complexes, restaurants and easy access to Nagar Road. The Aqua Line has a station here.",
    landmarks: ["Nagar Road", "Aga Khan Palace (nearby)"],
    metro: ["kalyani-nagar", "yerawada", "ramwadi"],
  },
  {
    slug: "viman-nagar",
    name: "Viman Nagar",
    lat: 18.5679,
    lng: 73.9143,
    radiusKm: 2,
    description:
      "A busy residential and commercial area next to Pune Airport, with a large student and young-professional population. Phoenix Marketcity and a Symbiosis campus are nearby.",
    landmarks: ["Pune Airport", "Phoenix Marketcity", "Symbiosis Viman Nagar campus"],
    metro: ["ramwadi"],
  },
  {
    slug: "kharadi",
    name: "Kharadi",
    lat: 18.5515,
    lng: 73.942,
    radiusKm: 2.5,
    description:
      "A fast-grown IT suburb in east Pune built around EON IT Park and World Trade Center Pune. Most housing is in newer apartment complexes along Kharadi–Mundhwa Road and Nagar Road.",
    landmarks: ["EON IT Park", "World Trade Center Pune", "Nagar Road"],
    metro: [],
  },
  {
    slug: "wagholi",
    name: "Wagholi",
    lat: 18.5808,
    lng: 73.9787,
    radiusKm: 2.5,
    description:
      "An expanding suburb on the Pune–Ahmednagar highway, east of Kharadi. It has many newer apartment projects and is often chosen for budget-friendly space near the eastern IT parks.",
    landmarks: ["Pune–Ahmednagar highway", "Kesnand Road"],
    metro: [],
  },
  {
    slug: "magarpatta",
    name: "Magarpatta",
    lat: 18.5158,
    lng: 73.928,
    radiusKm: 1.6,
    description:
      "A planned township in Hadapsar with offices, homes, schools and parks inside one campus. Magarpatta Cybercity is a major IT employer in east Pune.",
    landmarks: ["Magarpatta Cybercity", "Seasons Mall", "Amanora Park Town (nearby)"],
    metro: [],
    aliases: ["Magarpatta City"],
  },
  {
    slug: "hadapsar",
    name: "Hadapsar",
    lat: 18.5018,
    lng: 73.9389,
    radiusKm: 2.5,
    description:
      "A large south-eastern suburb on the Pune–Solapur highway, around Magarpatta and Amanora. It mixes older neighbourhoods with newer townships and has a big IT and industrial workforce.",
    landmarks: ["Pune–Solapur highway", "Amanora Park Town", "Hadapsar Industrial Estate"],
    metro: [],
  },
  {
    slug: "kondhwa",
    name: "Kondhwa",
    lat: 18.4699,
    lng: 73.8905,
    radiusKm: 2.2,
    description:
      "A southern residential area with a mix of older housing and newer apartment complexes, near NIBM Road. It is largely car- and bus-dependent, with no metro station nearby.",
    landmarks: ["NIBM Road", "Kondhwa Road"],
    metro: [],
  },
  {
    slug: "camp",
    name: "Camp",
    lat: 18.5158,
    lng: 73.88,
    radiusKm: 1.5,
    description:
      "Pune Cantonment, known locally as Camp, is a historic central district with MG Road and East Street shopping. It is close to Pune Railway Station.",
    landmarks: ["MG Road", "East Street", "Pune Railway Station"],
    metro: ["pune-railway-station", "ruby-hall-clinic"],
    aliases: ["Pune Cantonment", "Pune Camp"],
  },
  {
    slug: "swargate",
    name: "Swargate",
    lat: 18.5018,
    lng: 73.8636,
    radiusKm: 1.5,
    description:
      "A major transport junction in south-central Pune, with a large bus depot and the southern end of the Purple Line metro. Housing is mostly older apartments in the surrounding peths and colonies.",
    landmarks: ["Swargate bus depot", "Sarasbaug", "Parvati Hill"],
    metro: ["swargate", "mandai"],
  },
  {
    slug: "katraj",
    name: "Katraj",
    lat: 18.4575,
    lng: 73.8677,
    radiusKm: 2.2,
    description:
      "A southern suburb on the Pune–Satara road, known for the Rajiv Gandhi Zoological Park. Bharati Vidyapeeth's campus nearby makes it popular with students.",
    landmarks: ["Rajiv Gandhi Zoological Park", "Bharati Vidyapeeth", "Katraj Lake"],
    metro: [],
  },
  {
    slug: "aundh",
    name: "Aundh",
    lat: 18.558,
    lng: 73.8075,
    radiusKm: 1.8,
    description:
      "A well-established residential area in north-west Pune with good schools, hospitals and shops along ITI Road. Savitribai Phule Pune University is a short ride away.",
    landmarks: ["ITI Road", "Savitribai Phule Pune University (nearby)", "Aundh Road"],
    metro: [],
  },
  {
    slug: "pashan",
    name: "Pashan",
    lat: 18.539,
    lng: 73.793,
    radiusKm: 1.8,
    description:
      "A greener residential area in west Pune around Pashan Lake and the hills. It is home to research institutions such as NCL and IISER Pune.",
    landmarks: ["Pashan Lake", "NCL", "IISER Pune", "Sus Road"],
    metro: [],
  },
  {
    slug: "baner",
    name: "Baner",
    lat: 18.559,
    lng: 73.7868,
    radiusKm: 2,
    description:
      "A popular west-Pune suburb along Baner Road, with offices, restaurants and many newer apartment complexes. It is a common choice for people working in Hinjewadi or Balewadi.",
    landmarks: ["Baner Road", "Baner Hill", "Balewadi High Street (nearby)"],
    metro: [],
  },
  {
    slug: "balewadi",
    name: "Balewadi",
    lat: 18.5765,
    lng: 73.77,
    radiusKm: 1.8,
    description:
      "A newer residential and office area next to Baner, home to the Shree Shiv Chhatrapati Sports Complex. Balewadi High Street is a well-known dining strip.",
    landmarks: ["Shree Shiv Chhatrapati Sports Complex", "Balewadi High Street"],
    metro: [],
  },
  {
    slug: "bavdhan",
    name: "Bavdhan",
    lat: 18.52,
    lng: 73.782,
    radiusKm: 1.8,
    description:
      "A hilly residential suburb off the Mumbai–Bengaluru highway near Chandni Chowk. It offers quick access to Kothrud, Pashan and the road towards Hinjewadi and Lavale.",
    landmarks: ["Chandni Chowk", "Mumbai–Bengaluru highway"],
    metro: [],
  },
  {
    slug: "hinjewadi",
    name: "Hinjewadi",
    lat: 18.5913,
    lng: 73.7389,
    radiusKm: 3,
    description:
      "Home to the Rajiv Gandhi Infotech Park (Phases 1–3), Pune's largest IT hub. Housing is mostly in apartment complexes in and around the phases; traffic at peak hours can be heavy.",
    landmarks: ["Rajiv Gandhi Infotech Park Phase 1", "Phase 2", "Phase 3"],
    metro: [],
    aliases: ["Hinjawadi"],
  },
  {
    slug: "wakad",
    name: "Wakad",
    lat: 18.5987,
    lng: 73.7652,
    radiusKm: 2,
    description:
      "A residential suburb next to Hinjewadi along the Mumbai–Bengaluru highway, popular with IT professionals. It has many apartment complexes, malls and schools.",
    landmarks: [
      "Dange Chowk",
      "Mumbai–Bengaluru highway",
      "Phoenix Mall of the Millennium (nearby)",
    ],
    metro: [],
  },
  {
    slug: "pimple-saudagar",
    name: "Pimple Saudagar",
    lat: 18.599,
    lng: 73.798,
    radiusKm: 1.6,
    description:
      "A residential area in Pimpri-Chinchwad with many apartment societies, shops and schools. It is reasonably placed for both Hinjewadi and the Purple Line metro.",
    landmarks: ["Kunal Icon Road", "Rahatani (nearby)"],
    metro: ["kasarwadi"],
  },
  {
    slug: "pimpri-chinchwad",
    name: "Pimpri-Chinchwad",
    lat: 18.6298,
    lng: 73.7997,
    radiusKm: 3,
    description:
      "Pune's twin city to the north-west, with a large industrial base and established residential areas. The Purple Line metro starts at PCMC and runs into central Pune.",
    landmarks: ["PCMC Building", "Pimpri", "Chinchwad", "Nigdi (nearby)"],
    metro: ["pcmc", "sant-tukaram-nagar", "bhosari"],
    aliases: ["Pimpri", "Chinchwad", "PCMC"],
  },
];

const PUNE_NEAR: Omit<NearDestination, "citySlug">[] = [
  {
    slug: "coep",
    name: "COEP Technological University",
    shortName: "COEP",
    kind: "college",
    lat: 18.5293,
    lng: 73.8566,
    area: "shivajinagar",
    radiusKm: 4,
    blurb: "One of India's oldest engineering colleges, on Wellesley Road in Shivajinagar.",
  },
  {
    slug: "fergusson-college",
    name: "Fergusson College",
    shortName: "Fergusson",
    kind: "college",
    lat: 18.5236,
    lng: 73.841,
    area: "deccan-gymkhana",
    radiusKm: 4,
    blurb: "A historic arts and science college on FC Road.",
  },
  {
    slug: "sppu",
    name: "Savitribai Phule Pune University",
    shortName: "SPPU",
    kind: "college",
    lat: 18.552,
    lng: 73.825,
    area: "aundh",
    radiusKm: 4,
    blurb: "Pune's state university campus at Ganeshkhind, between Aundh and Shivajinagar.",
  },
  {
    slug: "mit-wpu",
    name: "MIT World Peace University (Kothrud)",
    shortName: "MIT-WPU",
    kind: "college",
    lat: 18.5185,
    lng: 73.815,
    area: "kothrud",
    radiusKm: 4,
    blurb: "A large private university campus in Kothrud, near Paud Road.",
  },
  {
    slug: "symbiosis-sb-road",
    name: "Symbiosis, Senapati Bapat Road",
    shortName: "Symbiosis SB Road",
    kind: "college",
    lat: 18.5385,
    lng: 73.8306,
    area: "shivajinagar",
    radiusKm: 4,
    blurb: "Symbiosis campus on Senapati Bapat Road, close to Shivajinagar and Model Colony.",
  },
  {
    slug: "symbiosis-viman-nagar",
    name: "Symbiosis, Viman Nagar",
    shortName: "Symbiosis Viman Nagar",
    kind: "college",
    lat: 18.5679,
    lng: 73.9143,
    area: "viman-nagar",
    radiusKm: 4,
    blurb: "Symbiosis campus in Viman Nagar, near Pune Airport.",
  },
  {
    slug: "symbiosis-lavale",
    name: "Symbiosis, Lavale (Hill Base)",
    shortName: "Symbiosis Lavale",
    kind: "college",
    lat: 18.5398,
    lng: 73.7289,
    area: "bavdhan",
    radiusKm: 6,
    blurb:
      "Symbiosis International University's hilltop campus at Lavale, on the western edge of the city.",
  },
  {
    slug: "flame-university",
    name: "FLAME University",
    shortName: "FLAME",
    kind: "college",
    lat: 18.5246,
    lng: 73.7296,
    area: "bavdhan",
    radiusKm: 6,
    blurb: "A liberal-education university at Lavale, west of Bavdhan.",
  },
  {
    slug: "hinjewadi-phase-1",
    name: "Hinjewadi Phase 1",
    shortName: "Hinjewadi Ph 1",
    kind: "office",
    lat: 18.5913,
    lng: 73.7389,
    area: "hinjewadi",
    radiusKm: 5,
    blurb: "The first phase of the Rajiv Gandhi Infotech Park, closest to Wakad and the highway.",
  },
  {
    slug: "hinjewadi-phase-2",
    name: "Hinjewadi Phase 2",
    shortName: "Hinjewadi Ph 2",
    kind: "office",
    lat: 18.5853,
    lng: 73.717,
    area: "hinjewadi",
    radiusKm: 5,
    blurb: "The middle phase of the Rajiv Gandhi Infotech Park, west of Phase 1.",
  },
  {
    slug: "hinjewadi-phase-3",
    name: "Hinjewadi Phase 3",
    shortName: "Hinjewadi Ph 3",
    kind: "office",
    lat: 18.5868,
    lng: 73.6935,
    area: "hinjewadi",
    radiusKm: 5,
    blurb: "The westernmost phase of the Rajiv Gandhi Infotech Park, towards Maan.",
  },
  {
    slug: "magarpatta-cybercity",
    name: "Magarpatta Cybercity",
    shortName: "Magarpatta",
    kind: "office",
    lat: 18.5158,
    lng: 73.928,
    area: "magarpatta",
    radiusKm: 5,
    blurb: "The IT park inside Magarpatta township in Hadapsar.",
  },
  {
    slug: "eon-it-park",
    name: "EON IT Park, Kharadi",
    shortName: "EON Kharadi",
    kind: "office",
    lat: 18.5524,
    lng: 73.9497,
    area: "kharadi",
    radiusKm: 5,
    blurb: "A large IT park and SEZ in Kharadi, east Pune.",
  },
  {
    slug: "wtc-kharadi",
    name: "World Trade Center Pune, Kharadi",
    shortName: "WTC Kharadi",
    kind: "office",
    lat: 18.5556,
    lng: 73.9477,
    area: "kharadi",
    radiusKm: 5,
    blurb: "Office towers at Kharadi, next to EON IT Park.",
  },
  {
    slug: "baner-balewadi-offices",
    name: "Baner–Balewadi business district",
    shortName: "Baner–Balewadi",
    kind: "office",
    lat: 18.57,
    lng: 73.779,
    area: "balewadi",
    radiusKm: 4,
    blurb: "Offices along Baner Road and around Balewadi High Street.",
  },
  {
    slug: "pune-station",
    name: "Pune Railway Station",
    shortName: "Pune Station",
    kind: "transit",
    lat: 18.5286,
    lng: 73.8743,
    area: "camp",
    radiusKm: 4,
    blurb: "Pune Junction, the city's main railway station, with an Aqua Line metro stop.",
  },
];

const PUNE: City = {
  slug: "pune",
  name: "Pune",
  state: "Maharashtra",
  launched: true,
  centre: { lat: 18.5204, lng: 73.8567 },
  bbox: { south: 18.4, west: 73.65, north: 18.7, east: 74.05 },
  cityAliases: ["Pune", "Pimpri", "Chinchwad", "PCMC", "Pimpri-Chinchwad", "Hinjewadi"],
  neighbourhoods: PUNE_AREAS.map((a) => ({ ...a, citySlug: "pune" })),
  near: PUNE_NEAR.map((n) => ({ ...n, citySlug: "pune" })),
  metro: PUNE_METRO,
  metroNote:
    "Pune Metro currently runs two lines: the Purple Line (PCMC–Swargate) and the Aqua Line (Vanaz–Ramwadi), meeting at Civil Court. Further lines and extensions are planned or under construction; check Maha-Metro for current services and timings.",
};

// ---------------------------------------------------------------------------
// Upcoming cities (not launched: no public pages, no sitemap entries)
// ---------------------------------------------------------------------------

function basicAreas(
  citySlug: string,
  rows: Array<[slug: string, name: string, lat: number, lng: number, radiusKm: number]>,
): Neighbourhood[] {
  return rows.map(([slug, name, lat, lng, radiusKm]) => ({
    slug,
    name,
    citySlug,
    lat,
    lng,
    radiusKm,
    description: "",
    landmarks: [],
    metro: [],
  }));
}

const MUMBAI: City = {
  slug: "mumbai",
  name: "Mumbai",
  state: "Maharashtra",
  launched: false,
  centre: { lat: 19.076, lng: 72.8777 },
  bbox: { south: 18.89, west: 72.77, north: 19.3, east: 73.05 },
  cityAliases: ["Mumbai", "Bombay"],
  neighbourhoods: basicAreas("mumbai", [
    ["andheri-west", "Andheri West", 19.1364, 72.8296, 2],
    ["bandra-west", "Bandra West", 19.0596, 72.8295, 1.8],
    ["powai", "Powai", 19.1176, 72.906, 2],
    ["lower-parel", "Lower Parel", 18.998, 72.83, 1.5],
    ["goregaon", "Goregaon", 19.1663, 72.8526, 2],
  ]),
  near: [],
  metro: [],
};

const BENGALURU: City = {
  slug: "bengaluru",
  name: "Bengaluru",
  state: "Karnataka",
  launched: false,
  centre: { lat: 12.9716, lng: 77.5946 },
  bbox: { south: 12.75, west: 77.4, north: 13.15, east: 77.85 },
  cityAliases: ["Bengaluru", "Bangalore"],
  neighbourhoods: basicAreas("bengaluru", [
    ["koramangala", "Koramangala", 12.9352, 77.6245, 2],
    ["indiranagar", "Indiranagar", 12.9784, 77.6408, 1.8],
    ["whitefield", "Whitefield", 12.9698, 77.75, 3],
    ["hsr-layout", "HSR Layout", 12.9116, 77.6474, 2],
    ["electronic-city", "Electronic City", 12.8452, 77.6602, 3],
  ]),
  near: [],
  metro: [],
};

const HYDERABAD: City = {
  slug: "hyderabad",
  name: "Hyderabad",
  state: "Telangana",
  launched: false,
  centre: { lat: 17.385, lng: 78.4867 },
  bbox: { south: 17.2, west: 78.25, north: 17.6, east: 78.7 },
  cityAliases: ["Hyderabad", "Secunderabad"],
  neighbourhoods: basicAreas("hyderabad", [
    ["hitec-city", "HITEC City", 17.4435, 78.3772, 2],
    ["gachibowli", "Gachibowli", 17.4401, 78.3489, 2.2],
    ["madhapur", "Madhapur", 17.4483, 78.3915, 1.8],
    ["kondapur", "Kondapur", 17.46, 78.357, 1.8],
    ["banjara-hills", "Banjara Hills", 17.4156, 78.4347, 2],
  ]),
  near: [],
  metro: [],
};

export const CITIES: City[] = [PUNE, MUMBAI, BENGALURU, HYDERABAD];

// ---------------------------------------------------------------------------
// Lookups & pure helpers
// ---------------------------------------------------------------------------

function distKm(a: LatLng, b: LatLng): number {
  // Local haversine (kept here so this module has no imports).
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function launchedCities(): City[] {
  return CITIES.filter((c) => c.launched);
}

export function getCity(slug: string): City | undefined {
  return CITIES.find((c) => c.slug === slug);
}

export function getNeighbourhood(slug: string): { city: City; area: Neighbourhood } | undefined {
  for (const city of CITIES) {
    const area = city.neighbourhoods.find((a) => a.slug === slug);
    if (area) return { city, area };
  }
  return undefined;
}

export function getNearDestination(
  slug: string,
): { city: City; dest: NearDestination } | undefined {
  for (const city of CITIES) {
    const dest = city.near.find((d) => d.slug === slug);
    if (dest) return { city, dest };
  }
  return undefined;
}

export function getMetroStation(id: string): MetroStation | undefined {
  for (const city of CITIES) {
    const s = city.metro.find((m) => m.id === id);
    if (s) return s;
  }
  return undefined;
}

export function inBBox(p: LatLng, b: BBox): boolean {
  return p.lat >= b.south && p.lat <= b.north && p.lng >= b.west && p.lng <= b.east;
}

/** The city whose bbox contains the point, or whose aliases match the city text. */
export function cityFor(opts: { lat?: number | null; lng?: number | null; city?: string | null }) {
  if (typeof opts.lat === "number" && typeof opts.lng === "number") {
    const hit = CITIES.find((c) => inBBox({ lat: opts.lat!, lng: opts.lng! }, c.bbox));
    if (hit) return hit;
  }
  const text = (opts.city ?? "").trim().toLowerCase();
  if (!text) return undefined;
  return CITIES.find((c) => c.cityAliases.some((a) => text.includes(a.toLowerCase())));
}

/** Other neighbourhoods in the same city, nearest first. */
export function nearbyNeighbourhoods(area: Neighbourhood, limit = 5): Neighbourhood[] {
  const city = getCity(area.citySlug);
  if (!city) return [];
  return city.neighbourhoods
    .filter((a) => a.slug !== area.slug)
    .map((a) => ({ a, d: distKm(area, a) }))
    .sort((x, y) => x.d - y.d)
    .slice(0, limit)
    .map((x) => x.a);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Best-effort neighbourhood for a listing. Coordinates win: the area whose
 * centre is nearest relative to its radius (must be inside 1.0× radius).
 * Without coordinates (or outside every radius), match the area name or an
 * alias as a whole word in the free-text address.
 */
export function assignNeighbourhood(
  city: City,
  row: { lat?: number | null; lng?: number | null; address?: string | null },
): Neighbourhood | undefined {
  if (typeof row.lat === "number" && typeof row.lng === "number") {
    let best: { a: Neighbourhood; score: number } | undefined;
    for (const a of city.neighbourhoods) {
      const score = distKm({ lat: row.lat, lng: row.lng }, a) / a.radiusKm;
      if (score <= 1 && (!best || score < best.score)) best = { a, score };
    }
    if (best) return best.a;
  }
  const addr = (row.address ?? "").toLowerCase();
  if (!addr) return undefined;
  // Longer names first so "Pimple Saudagar" beats "Pimpri" style overlaps.
  const candidates = city.neighbourhoods
    .flatMap((a) => [a.name, ...(a.aliases ?? [])].map((n) => ({ a, n: n.toLowerCase() })))
    .sort((x, y) => y.n.length - x.n.length);
  for (const { a, n } of candidates) {
    if (new RegExp(`(^|[^a-z])${escapeRe(n)}([^a-z]|$)`).test(addr)) return a;
  }
  return undefined;
}

export const NEAR_KIND_LABEL: Record<NearKind, string> = {
  college: "Colleges",
  office: "Offices & IT parks",
  transit: "Transit hubs",
};
