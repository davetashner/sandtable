/**
 * Starter pronunciations for the names a narrator meets in these campaigns
 * (`sand-vys.16`). An export takes only the entries its era uses; after that the
 * project's own `glossary.json` is the record, edited by ear in Audio Studio,
 * and a re-export never overwrites an entry already there.
 *
 * VoxCPM 2 guidelines:
 *   - Test native spelling first — the model already reads most Japanese and
 *     well-known historical names fluently on its own.
 *   - Strip Unicode macrons to plain ASCII (Chūichi → Chuichi) rather than
 *     exploding names into multi-hyphen dictionary syllables, which cause the
 *     model to slow down and sound out each syllable.
 *   - When a phonetic hint is genuinely needed, blend it into a single natural
 *     word (Aganya, Kastelno, Shleefen) and avoid 2+ hyphens or ALL-CAPS.
 */
export const NARRATION_GLOSSARY: Readonly<Record<string, string>> = {
  // Initialisms, letter by letter
  BEF: 'B E F',
  GHQ: 'G H Q',
  OHL: 'O H L',
  PBY: 'P B Y',
  YFD: 'Y F D',

  // Aircraft and hull numbers
  'B-17': 'B seventeen',
  'B-17s': 'B seventeens',
  'P-40': 'P forty',
  'YFD-2': 'Wye Eff Dee two',

  // The Pacific — only terms that need macron-stripping or a blended hint
  // (VoxCPM 2 pronounces Nagumo, Yamamoto, Akagi, Kaga, Hitokappu, Kido Butai,
  // Hickam, Kimmel, Nimitz, Oahu, Fuchida, Kurusu, Nomura, etc. cleanly natively.)
  Agana: 'Aganya',
  Chūichi: 'Chuichi',
  Hiryū: 'Hiryu',
  Kaneohe: 'Kanayohay',
  Kichisaburō: 'Kichisaburo',
  Shōkaku: 'Shokaku',
  Sōryū: 'Soryu',
  Tōgō: 'Togo',
  Tokyo: 'Toekio',

  // The Western Front (blended spellings without multi-hyphen slowdowns)
  Aisne: 'Ain',
  Bertrix: 'Beartree',
  Beseler: 'Bayzuler',
  Bülow: 'Bewlo',
  Castelnau: 'Kastelno',
  Charleroi: 'Sharluhwah',
  Compiègne: 'Kompyenyuh',
  Dinant: 'Deenahn',
  Dixmude: 'Deeksmewd',
  Dubail: 'Dewbye',
  Épinal: 'Aypeenahl',
  Falkenhayn: 'Falkenhine',
  Foch: 'Fosh',
  "Franchet d'Espèrey": 'Frahnshay Desperay',
  Gallieni: 'Galyaynee',
  Ganzepoot: 'Hahnzuhpoht',
  Geeraert: 'Khayrart',
  Gheluvelt: 'Gayloovelt',
  Göttingen: 'Gertingen',
  Guise: 'Geez',
  Haig: 'Hayg',
  Hentsch: 'Hentch',
  Joffre: 'Zhoffruh',
  Kluck: 'Klook',
  Langemarck: 'Lahnguhmark',
  Lanrezac: 'Lahnruzack',
  Leman: 'Luhmahn',
  Liège: 'Lee-ezh',
  Ludendorff: 'Loodendorf',
  Maubeuge: 'Mohberzh',
  "Maud'huy": 'Mohdwee',
  Maunoury: 'Mohnooree',
  Meaux: 'Moh',
  Meuse: 'Merz',
  Moltke: 'Moltkuh',
  Mons: 'Monss',
  Morhange: 'Morahnzh',
  Mulhouse: 'Mewlooz',
  Namur: 'Nahmoor',
  Neufchâteau: 'Nerfshahtoh',
  Nieuwpoort: 'Nyewport',
  Oise: 'Wahz',
  Ourcq: 'Oork',
  Pfetterhouse: 'Fetterhooz',
  Reims: 'Rance',
  Rethel: 'Ruhtel',
  "Ronarc'h": 'Ronark',
  Rossignol: 'Roseenyol',
  Rupprecht: 'Rooprekt',
  'Saint-Gond': 'San Gon',
  Sambre: 'Sahmbruh',
  Sarrebourg: 'Sarboor',
  Schlieffen: 'Shleefen',
  Toul: 'Tool',
  Veurne: 'Vernuh',
  Vosges: 'Vozh',
  Ypres: 'Eepruh',
  Yser: 'Eezer',

  // Russia, revolution and civil war (blended spellings without multi-hyphen slowdowns)
  Brusilov: 'Brooseeloff',
  Budyonny: 'Boodyonee',
  Chelyabinsk: 'Chelyahbinsk',
  Denikin: 'Deneekin',
  Dzerzhinsky: 'Jerzhinskee',
  Ekaterinodar: 'Yekahtereenodar',
  'Gulyai-Polye': 'Goolyai Polyeh',
  Kerensky: 'Kehrenskee',
  Kolchak: 'Kolchahk',
  Kornilov: 'Korneeloff',
  Kronstadt: 'Kronshtaht',
  Makhno: 'Mahkno',
  Mogilev: 'Mahgeelyoff',
  Novorossiysk: 'Novoroseesk',
  Perekop: 'Pehrekop',
  Piłsudski: 'Pewsoodskee',
  Pskov: 'Puskoff',
  Sviyazhsk: 'Sveeyahzhsk',
  Tsaritsyn: 'Tsahreetsin',
  'Tsarskoe Selo': 'Tsarskoyeh Sehlo',
  Tukhachevsky: 'Tookhahchevskee',
  Wieprz: 'Vyepsh',
  Wrangel: 'Vrahngul',
  Yudenich: 'Yoodehnitch',
};

/** The entries whose term occurs in the text, matched the way Audio Studio does. */
export function glossaryFor(text: string): Record<string, string> {
  const used = Object.entries(NARRATION_GLOSSARY).filter(([term]) => {
    const flags = term === term.toUpperCase() ? 'u' : 'iu';
    const literal = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])`, flags).test(text);
  });
  return Object.fromEntries(used.sort(([a], [b]) => (a < b ? -1 : 1)));
}
