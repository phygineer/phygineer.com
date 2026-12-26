'use strict';
(function () {
  const NA = 'na', SA = 'sa', EU = 'eu', AF = 'af', AS = 'as', AU = 'au';
  const INF = 'infantry', CAV = 'cavalry', ART = 'artillery';

  const CONTINENTS = {
    na: { id: NA, name: 'North America', bonus: 5, color: '#c45c4a' },
    sa: { id: SA, name: 'South America', bonus: 2, color: '#d4a03c' },
    eu: { id: EU, name: 'Europe', bonus: 5, color: '#4a7ec4' },
    af: { id: AF, name: 'Africa', bonus: 3, color: '#c49a4a' },
    as: { id: AS, name: 'Asia', bonus: 7, color: '#6a9a4a' },
    au: { id: AU, name: 'Australia', bonus: 2, color: '#7a5cb4' },
  };

  // Irregular board polygons — packed, recognisable continents, shared-looking borders.
  const TERRITORIES = [
    { id: 'alaska', name: 'Alaska', short: 'Ala', continent: NA, type: INF, pts: [[20, 70], [90, 40], [140, 55], [130, 120], [70, 140], [18, 110]] },
    { id: 'nw-territory', name: 'Northwest Territory', short: 'NWT', continent: NA, type: CAV, pts: [[140, 55], [230, 30], [310, 40], [300, 105], [210, 120], [130, 120]] },
    { id: 'greenland', name: 'Greenland', short: 'Grn', continent: NA, type: ART, pts: [[330, 20], [410, 18], [450, 50], [430, 110], [350, 125], [310, 80]] },
    { id: 'alberta', name: 'Alberta', short: 'Alb', continent: NA, type: INF, pts: [[70, 140], [130, 120], [210, 120], [200, 185], [95, 200], [45, 165]] },
    { id: 'ontario', name: 'Ontario', short: 'Ont', continent: NA, type: CAV, pts: [[210, 120], [300, 105], [310, 80], [330, 150], [270, 200], [200, 185]] },
    { id: 'quebec', name: 'Quebec', short: 'Que', continent: NA, type: ART, pts: [[310, 80], [350, 125], [415, 113], [410, 160], [360, 205], [270, 200], [330, 150]] },
    { id: 'western-us', name: 'Western States', short: 'WSt', continent: NA, type: INF, pts: [[45, 165], [95, 200], [200, 185], [190, 255], [85, 270], [30, 220]] },
    { id: 'eastern-us', name: 'Eastern States', short: 'ESt', continent: NA, type: CAV, pts: [[200, 185], [270, 200], [360, 205], [340, 265], [220, 275], [190, 255]] },
    { id: 'central-america', name: 'Central America', short: 'CAm', continent: NA, type: ART, pts: [[85, 270], [190, 255], [220, 275], [200, 330], [120, 345], [70, 310]] },

    { id: 'venezuela', name: 'Venezuela', short: 'Ven', continent: SA, type: INF, pts: [[120, 345], [200, 330], [255, 350], [235, 405], [145, 412], [100, 375]] },
    { id: 'peru', name: 'Peru', short: 'Per', continent: SA, type: CAV, pts: [[100, 375], [145, 412], [235, 405], [195, 495], [115, 508], [80, 440]] },
    { id: 'brazil', name: 'Brazil', short: 'Bra', continent: SA, type: ART, pts: [[235, 405], [255, 350], [330, 365], [345, 455], [265, 510], [195, 495]] },
    { id: 'argentina', name: 'Argentina', short: 'Arg', continent: SA, type: INF, pts: [[115, 508], [195, 495], [265, 510], [245, 590], [155, 600], [100, 550]] },

    { id: 'iceland', name: 'Iceland', short: 'Ice', continent: EU, type: CAV, pts: [[455, 45], [505, 35], [530, 65], [510, 100], [465, 108], [445, 78]] },
    { id: 'great-britain', name: 'Great Britain', short: 'GB', continent: EU, type: ART, pts: [[450, 115], [500, 105], [530, 125], [518, 172], [465, 182], [430, 152]] },
    { id: 'scandinavia', name: 'Scandinavia', short: 'Sca', continent: EU, type: INF, pts: [[530, 65], [590, 25], [650, 40], [638, 105], [570, 125], [530, 125], [510, 100]] },
    { id: 'ukraine', name: 'Eastern Europe', short: 'EEu', continent: EU, type: CAV, pts: [[638, 105], [650, 40], [730, 55], [750, 145], [685, 188], [605, 178], [570, 125]] },
    { id: 'n-europe', name: 'Northern Europe', short: 'NEu', continent: EU, type: ART, pts: [[530, 125], [570, 125], [605, 178], [555, 200], [505, 192], [518, 172]] },
    { id: 'w-europe', name: 'Western Europe', short: 'WEu', continent: EU, type: INF, pts: [[430, 152], [465, 182], [505, 192], [495, 245], [438, 258], [395, 215]] },
    { id: 's-europe', name: 'Southern Europe', short: 'SEu', continent: EU, type: CAV, pts: [[505, 192], [555, 200], [605, 178], [625, 225], [565, 258], [495, 245]] },

    { id: 'n-africa', name: 'North Africa', short: 'NAf', continent: AF, type: ART, pts: [[395, 215], [438, 258], [495, 245], [565, 258], [555, 335], [455, 355], [365, 305]] },
    { id: 'egypt', name: 'Egypt', short: 'Egy', continent: AF, type: INF, pts: [[565, 258], [625, 225], [670, 255], [658, 310], [595, 335], [555, 335]] },
    { id: 'e-africa', name: 'East Africa', short: 'EAf', continent: AF, type: CAV, pts: [[595, 335], [658, 310], [695, 345], [682, 435], [605, 448], [555, 395]] },
    { id: 'congo', name: 'Congo', short: 'Con', continent: AF, type: ART, pts: [[455, 355], [555, 335], [595, 335], [555, 395], [508, 438], [430, 418]] },
    { id: 's-africa', name: 'South Africa', short: 'SAf', continent: AF, type: INF, pts: [[430, 418], [508, 438], [555, 395], [605, 448], [575, 525], [475, 538], [415, 485]] },
    { id: 'madagascar', name: 'Madagascar', short: 'Mad', continent: AF, type: CAV, pts: [[638, 468], [680, 458], [694, 505], [664, 562], [626, 545]] },

    { id: 'middle-east', name: 'Middle East', short: 'M.E', continent: AS, type: ART, pts: [[625, 225], [685, 188], [740, 215], [728, 280], [670, 310], [658, 310], [670, 255]] },
    { id: 'afghanistan', name: 'Afghanistan', short: 'Afg', continent: AS, type: INF, pts: [[685, 188], [750, 145], [800, 145], [788, 220], [740, 215]] },
    { id: 'ural', name: 'Ural', short: 'Ura', continent: AS, type: CAV, pts: [[730, 55], [810, 35], [840, 95], [800, 145], [750, 145]] },
    { id: 'siberia', name: 'Siberia', short: 'Sib', continent: AS, type: ART, pts: [[810, 35], [910, 18], [940, 70], [880, 115], [840, 95]] },
    { id: 'yakutsk', name: 'Yakutsk', short: 'Yak', continent: AS, type: INF, pts: [[910, 18], [995, 28], [1010, 80], [950, 105], [940, 70]] },
    { id: 'kamchatka', name: 'Kamchatka', short: 'Kam', continent: AS, type: CAV, pts: [[995, 28], [1075, 50], [1085, 125], [1020, 155], [960, 125], [1010, 80]] },
    { id: 'irkutsk', at: [903, 128], name: 'Irkutsk', short: 'Irk', continent: AS, type: ART, pts: [[880, 115], [950, 105], [960, 125], [920, 168], [850, 168]] },
    { id: 'mongolia', at: [955, 177], name: 'Mongolia', short: 'Mon', continent: AS, type: INF, pts: [[850, 168], [920, 168], [960, 125], [1020, 155], [980, 205], [870, 215]] },
    { id: 'japan', name: 'Japan', short: 'Jap', continent: AS, type: CAV, pts: [[1035, 165], [1078, 155], [1092, 215], [1055, 245], [1015, 225]] },
    { id: 'china', name: 'China', short: 'Chi', continent: AS, type: ART, pts: [[800, 145], [840, 95], [850, 168], [870, 215], [845, 265], [765, 275], [788, 220]] },
    { id: 'india', name: 'India', short: 'Ind', continent: AS, type: INF, pts: [[740, 215], [788, 220], [765, 275], [735, 335], [675, 325], [670, 310], [728, 280]] },
    { id: 'siam', name: 'Siam', short: 'Sia', continent: AS, type: CAV, pts: [[765, 275], [845, 265], [868, 318], [815, 355], [735, 335]] },

    { id: 'indonesia', name: 'Indonesia', short: 'Ido', continent: AU, type: ART, pts: [[775, 370], [868, 358], [878, 398], [820, 435], [745, 420]] },
    { id: 'new-guinea', name: 'New Guinea', short: 'NGu', continent: AU, type: INF, pts: [[900, 348], [980, 338], [1000, 388], [940, 416], [896, 406]] },
    { id: 'w-australia', name: 'Western Australia', short: 'WAu', continent: AU, type: CAV, pts: [[745, 435], [820, 435], [870, 465], [840, 545], [748, 558], [708, 495]] },
    { id: 'e-australia', name: 'Eastern Australia', short: 'EAu', continent: AU, type: ART, pts: [[868, 408], [940, 418], [980, 455], [958, 538], [855, 550], [840, 545], [870, 465]] },
  ];

  const ADJ = {
    alaska: ['nw-territory', 'alberta', 'kamchatka'],
    'nw-territory': ['alaska', 'alberta', 'ontario', 'greenland'],
    greenland: ['nw-territory', 'ontario', 'quebec', 'iceland'],
    alberta: ['alaska', 'nw-territory', 'ontario', 'western-us'],
    ontario: ['nw-territory', 'alberta', 'western-us', 'eastern-us', 'quebec', 'greenland'],
    quebec: ['greenland', 'ontario', 'eastern-us'],
    'western-us': ['alberta', 'ontario', 'eastern-us', 'central-america'],
    'eastern-us': ['western-us', 'ontario', 'quebec', 'central-america'],
    'central-america': ['western-us', 'eastern-us', 'venezuela'],
    venezuela: ['central-america', 'peru', 'brazil'],
    peru: ['venezuela', 'brazil', 'argentina'],
    brazil: ['venezuela', 'peru', 'argentina', 'n-africa'],
    argentina: ['peru', 'brazil'],
    iceland: ['greenland', 'great-britain', 'scandinavia'],
    'great-britain': ['iceland', 'scandinavia', 'n-europe', 'w-europe'],
    scandinavia: ['iceland', 'great-britain', 'n-europe', 'ukraine'],
    ukraine: ['scandinavia', 'n-europe', 's-europe', 'ural', 'afghanistan', 'middle-east'],
    'n-europe': ['great-britain', 'scandinavia', 'ukraine', 's-europe', 'w-europe'],
    'w-europe': ['great-britain', 'n-europe', 's-europe', 'n-africa'],
    's-europe': ['w-europe', 'n-europe', 'ukraine', 'middle-east', 'egypt', 'n-africa'],
    'n-africa': ['brazil', 'w-europe', 's-europe', 'egypt', 'e-africa', 'congo'],
    egypt: ['s-europe', 'n-africa', 'middle-east', 'e-africa'],
    'e-africa': ['egypt', 'n-africa', 'congo', 's-africa', 'madagascar', 'middle-east'],
    congo: ['n-africa', 'e-africa', 's-africa'],
    's-africa': ['congo', 'e-africa', 'madagascar'],
    madagascar: ['e-africa', 's-africa'],
    'middle-east': ['s-europe', 'ukraine', 'afghanistan', 'india', 'egypt', 'e-africa'],
    afghanistan: ['ukraine', 'ural', 'china', 'india', 'middle-east'],
    ural: ['ukraine', 'siberia', 'china', 'afghanistan'],
    siberia: ['ural', 'yakutsk', 'irkutsk', 'mongolia', 'china'],
    yakutsk: ['siberia', 'irkutsk', 'kamchatka'],
    kamchatka: ['yakutsk', 'irkutsk', 'mongolia', 'japan', 'alaska'],
    irkutsk: ['siberia', 'yakutsk', 'kamchatka', 'mongolia'],
    mongolia: ['siberia', 'irkutsk', 'kamchatka', 'japan', 'china'],
    japan: ['kamchatka', 'mongolia'],
    china: ['afghanistan', 'ural', 'siberia', 'mongolia', 'siam', 'india'],
    india: ['middle-east', 'afghanistan', 'china', 'siam'],
    siam: ['india', 'china', 'indonesia'],
    indonesia: ['siam', 'new-guinea', 'w-australia'],
    'new-guinea': ['indonesia', 'w-australia', 'e-australia'],
    'w-australia': ['indonesia', 'new-guinea', 'e-australia'],
    'e-australia': ['new-guinea', 'w-australia'],
  };

  const SEA_LINKS = [
    ['alaska', 'kamchatka'],
    ['greenland', 'iceland'],
    ['iceland', 'great-britain'],
    ['brazil', 'n-africa'],
    ['siam', 'indonesia'],
    ['japan', 'kamchatka'],
    ['japan', 'mongolia'],
    ['madagascar', 'e-africa'],
    ['madagascar', 's-africa'],
  ];

  function centroid(pts) {
    let x = 0, y = 0;
    for (const p of pts) { x += p[0]; y += p[1]; }
    return { x: x / pts.length, y: y / pts.length };
  }

  function pathFromPts(pts) {
    return pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ') + ' Z';
  }

  const byId = {};
  for (const t of TERRITORIES) {
    const c = centroid(t.pts);
    [t.cx, t.cy] = t.at || [Math.round(c.x), Math.round(c.y)]; // `at` keeps two close labels apart.
    t.path = pathFromPts(t.pts);
    byId[t.id] = t;
  }

  const continentTerritories = {};
  for (const c of Object.keys(CONTINENTS)) continentTerritories[c] = [];
  for (const t of TERRITORIES) continentTerritories[t.continent].push(t.id);
  for (const c of Object.keys(CONTINENTS)) CONTINENTS[c].territories = continentTerritories[c];

  const IDS = TERRITORIES.map((t) => t.id);

  const RiskMap = {
    VIEW: { w: 1100, h: 620 },
    CONTINENTS,
    TERRITORIES,
    IDS,
    byId,
    ADJ,
    SEA_LINKS,
    INF, CAV, ART,
    neighbors(id) { return ADJ[id] || []; },
    areAdjacent(a, b) { return (ADJ[a] || []).includes(b); },
  };

  if (typeof window !== 'undefined') window.RiskMap = RiskMap;
  if (typeof module !== 'undefined' && module.exports) module.exports = RiskMap;
})();
