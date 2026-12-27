/**
 * Sites de référence choisis par l'utilisateur pour relever le taux CAD vers XOF.
 * L'application ouvre leur page dans un nouvel onglet et ne lit rien elle-même : leurs services de données
 * exigent une clé, qui n'a pas sa place dans une page publique.
 */
export const RATE_SOURCES = [
  { name: 'XE', url: 'https://www.xe.com/fr/currencyconverter/convert/?Amount=1&From=CAD&To=XOF' },
  { name: 'OANDA', url: 'https://www.oanda.com/currency-converter/fr/?from=CAD&to=XOF&amount=1' },
  { name: 'Wise', url: 'https://wise.com/fr/currency-converter/cad-to-xof-rate?amount=1' },
] as const
