/**
 * Starter pronunciations for the names a narrator meets in these campaigns
 * (`sand-vys.16`). An export takes only the entries its era uses; after that the
 * project's own `glossary.json` is the record, edited by ear in Audio Studio,
 * and a re-export never overwrites an entry already there.
 *
 * Audio Studio matches whole words, ignoring case unless a term is all capitals,
 * and puts the longest term first. The respellings are for an English speech
 * model, so they are approximations and not transcriptions.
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
  'YFD-2': 'Wye-Eff-Dee two',

  // The Pacific
  Agana: 'Ah-gahn-yah',
  Akagi: 'Ah-kah-ghee',
  Chūichi: 'Choo-ee-chee',
  Fuchida: 'Foo-chee-dah',
  Hickam: 'Hick-um',
  Hiryū: 'Heer-yoo',
  Hiryu: 'Heer-yoo',
  Hitokappu: 'Hee-toe-kahp-poo',
  Iba: 'Ee-bah',
  Isoroku: 'Ee-so-roh-koo',
  Kaga: 'Kah-gah',
  Kaneohe: 'Kah-nay-oh-hay',
  Kichisaburō: 'Kee-chee-sah-boo-roh',
  'Kido Butai': 'Kee-doh Boo-tye',
  Kimmel: 'Kim-ul',
  'Kota Bharu': 'Koh-tah Bah-roo',
  Kuantan: 'Kwahn-tahn',
  Kurils: 'Koo-rills',
  Kurusu: 'Koo-roo-soo',
  Mitsuo: 'Meet-soo-oh',
  Nagumo: 'Nah-goo-moh',
  Nimitz: 'Nim-its',
  Nomura: 'Noh-moo-rah',
  Oahu: 'Oh-ah-hoo',
  Opana: 'Oh-pah-nah',
  Patani: 'Pah-tah-nee',
  Shokaku: 'Show-kah-koo',
  Shōkaku: 'Show-kah-koo',
  Singora: 'Sing-gor-ah',
  Sōryū: 'Sor-yoo',
  Soryu: 'Sor-yoo',
  Togo: 'Toh-goh',
  Tōgō: 'Toh-goh',
  Yamamoto: 'Yah-mah-moh-toh',
  Zuikaku: 'Zoo-ee-kah-koo',

  // The Western Front
  Aisne: 'Ain',
  Bertrix: 'Bear-tree',
  Beseler: 'Bay-zuh-ler',
  Bülow: 'Bew-loh',
  Castelnau: 'Kass-tell-noh',
  Dubail: 'Dew-bye',
  Épinal: 'Ay-pee-nahl',
  Falkenhayn: 'Fal-ken-hine',
  Foch: 'Fosh',
  "Franchet d'Espèrey": 'Frahn-shay Dess-per-ay',
  Gallieni: 'Gal-yay-nee',
  Gheluvelt: 'Gay-loo-velt',
  Haig: 'Hayg',
  Hentsch: 'Hentch',
  Joffre: 'Zhoff-ruh',
  Kluck: 'Klook',
  Lanrezac: 'Lahn-ruh-zack',
  Leman: 'Luh-mahn',
  Liège: 'Lee-ezh',
  Ludendorff: 'Loo-den-dorf',
  Maunoury: 'Moh-noo-ree',
  Meaux: 'Moh',
  Meuse: 'Merz',
  Moltke: 'Molt-kuh',
  Mons: 'Monss',
  Namur: 'Nah-moor',
  Oise: 'Wahz',
  Ourcq: 'Oork',
  Reims: 'Rance',
  Schlieffen: 'Shlee-fen',
  Toul: 'Tool',
  Ypres: 'Ee-pruh',
  Yser: 'Ee-zer',

  // Russia, revolution and civil war
  Brusilov: 'Broo-see-loff',
  Budyonny: 'Boo-dyon-ee',
  Chelyabinsk: 'Chel-yah-binsk',
  Denikin: 'Den-ee-kin',
  Dzerzhinsky: 'Jer-zhin-skee',
  Ekaterinodar: 'Yeh-kah-teh-ree-noh-dar',
  'Gulyai-Polye': 'Gool-yai Pol-yeh',
  Kerensky: 'Keh-ren-skee',
  Kolchak: 'Kol-chahk',
  Kornilov: 'Kor-nee-loff',
  Kronstadt: 'Kron-shtaht',
  Makhno: 'Mahk-noh',
  Mogilev: 'Mah-ghee-lyoff',
  Novorossiysk: 'Noh-voh-roh-see-sk',
  Perekop: 'Peh-reh-kop',
  Piłsudski: 'Pew-sood-skee',
  Pskov: 'Puh-skoff',
  Sviyazhsk: 'Svee-yahzhsk',
  Tsaritsyn: 'Tsah-reet-sin',
  'Tsarskoe Selo': 'Tsar-skoy-eh Seh-loh',
  Tukhachevsky: 'Too-khah-chev-skee',
  Wieprz: 'Vyepsh',
  Wrangel: 'Vrahn-gul',
  Yudenich: 'Yoo-deh-nitch',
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
