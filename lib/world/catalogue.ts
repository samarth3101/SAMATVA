// One row per Pune retail specialism, in R01…R50 order. Base prices in INR
// are scenario assumptions for a single base pack, never live market rates.
const ranges = [
  'unit|A5 ruled notebook:45,A4 notebook:75,Graph notebook:40,Drawing book:55,Blue pen:10,Pencil:6,Eraser:5,Sharpener:10,Geometry box:120,Sketch pen set:65',
  'kg|Rice:65,Atta:48,Toor dal:140,Moong dal:120,Sugar:45,Salt:24,Poha:60,Rava:55,Chana dal:90,Jaggery:80',
  'bag|OPC cement 50 kg:390,PPC cement 50 kg:375,White cement 5 kg:180,Wall putty 20 kg:550,Tile adhesive 20 kg:400,Mortar 25 kg:240,Grout 1 kg:110,Plaster 25 kg:280,Concrete mix 25 kg:230,Fly ash 25 kg:120',
  'pack|Cotton rolls:60,Paper towels:70,Tissues:45,Hand wipes:40,Soap bars:75,Disposal bags:110,Paper cups:80,Shower caps:50,Hand towels:90,Cleaning cloths:80',
  'unit|Drill bit:85,Claw hammer:285,Spanner:120,Hacksaw:180,File tool:145,Screwdriver:95,Clamp:130,Tape measure:165,Allen key set:220,Pliers:190',
  'kg|Onion:35,Tomato:40,Potato:30,Cabbage:35,Carrot:55,Okra:65,Cucumber:40,Peas:95,Spinach:50,Capsicum:70',
  'kg|Apple:160,Banana:55,Papaya:45,Orange:80,Guava:60,Grapes:85,Mango:180,Pear:150,Chikoo:70,Pomegranate:155',
  'pack|Milk 500 ml:30,Curd 400 g:40,Butter 100 g:58,Paneer 200 g:90,Ghee 500 ml:340,Cheese 200 g:130,Lassi 200 ml:25,Buttermilk 500 ml:30,Shrikhand 250 g:90,Cream 200 ml:65',
  'kg|Pomfret:800,Prawns:550,Rohu:230,Surmai:880,Mackerel:320,Crab:600,Sardines:240,Catla:250,Squid:450,Basa:340',
  'kg|Chicken breast:335,Chicken curry cut:230,Chicken mince:320,Chicken wings:220,Drumsticks:290,Mutton curry cut:780,Mutton mince:850,Boneless mutton:950,Chicken thighs:310,Chicken strips:345',
  'kg|Wheat flour:45,Jowar flour:65,Bajra flour:55,Ragi flour:68,Rice flour:54,Besan:85,Multigrain atta:78,Maida:48,Barley flour:95,Corn flour:75',
  '100 g|Turmeric:32,Cumin:55,Chilli powder:45,Coriander powder:25,Black pepper:95,Tea:60,Cardamom:290,Garam masala:65,Mustard seed:22,Ajwain:35',
  'bunch|Marigold:50,Roses:100,Jasmine:150,Lilies:220,Gerbera:90,Lotus:120,Tuberose:110,Chrysanthemum:70,Orchids:260,Carnations:140',
  'copy|Marathi reader:110,Hindi reader:120,School atlas:250,Algebra workbook:145,Grammar guide:135,Science practicals:105,Poetry anthology:180,Picture dictionary:210,Exam papers:165,History workbook:125',
  'pack|A4 copier paper:310,A3 paper:520,Photo paper:185,Lamination pouches:130,Binding combs:100,Cover sheets:90,Kraft paper:75,Sticker sheets:115,Carbon paper:60,Gloss sheets:125',
  'unit|Ring binder:95,Document wallet:40,Desk tray:180,Index file:65,Desk pad:120,Calculator:400,Clipboard:70,Stapler:110,Pen holder:85,Whiteboard:570',
  'unit|Switch plate:65,Socket:90,LED bulb:95,Circuit breaker:220,Extension board:365,Batten light:280,Plug top:45,Ceiling rose:40,Junction box:55,Dimmer:175',
  'unit|PVC elbow:25,PVC tee:30,Ball valve:120,Tap washer:8,Drain trap:140,Stopcock:210,Pipe clamp:12,Reducer:29,Hose connector:58,Basin tap:395',
  'litre|Wall emulsion:245,Primer:140,Enamel:270,Exterior paint:350,Wood polish:320,Varnish:265,Distemper:95,Floor paint:230,Waterproof coat:310,Metal primer:175',
  'box|Ceramic tiles:425,Floor tiles:540,Wall tiles:490,Mosaic tiles:850,Granite tiles:1250,Porcelain tiles:790,Bathroom tiles:690,Terracotta tiles:550,Marble tiles:1190,Outdoor tiles:650',
  'unit|Wooden chair:2100,Study table:3900,Folding stool:650,Bedside table:1900,Bookshelf:3200,Office chair:4100,Coffee table:2650,Shoe rack:1700,Bench:2400,Dining table:6800',
  'unit|Steel bowl:120,Tiffin box:385,Pan:470,Kadai:650,Pressure cooker:1700,Ladle:80,Steel plate:155,Steel glass:95,Storage jar:180,Tea strainer:65',
  'unit|Phone case:210,Screen guard:145,USB C cable:195,Charger:550,Phone holder:240,Earphones:480,Power bank:1200,Travel adapter:490,Memory card:680,Selfie stick:360',
  'unit|Keyboard:650,Mouse:360,Webcam:1700,USB hub:485,HDMI cable:290,Router:1650,Laptop stand:780,SSD:3900,Pen drive:470,Mouse pad:110',
  'unit|Table fan:1800,Ceiling fan:2250,Electric kettle:840,Toaster:1250,Mixer grinder:2750,Iron:940,Induction hob:2500,Air cooler:6900,Vacuum cleaner:4600,Water purifier:9500',
  'unit|Round frame:780,Square frame:850,Metal frame:1100,Acetate frame:1300,Kids frame:650,Sunglasses:950,Lens cloth:65,Glasses case:140,Sport frame:1050,Frame cord:95',
  'unit|Shampoo:190,Conditioner:215,Moisturiser:180,Comb:45,Hair brush:150,Lip balm:95,Face wash:160,Nail polish:115,Kajal:130,Hair oil:140',
  'pack|Diapers:420,Baby wipes:145,Bibs:190,Muslin wraps:320,Baby socks:145,Baby towels:295,Washcloths:155,Baby vests:245,Changing mats:370,Baby caps:130',
  'unit|Dog food 1 kg:385,Cat food 1 kg:420,Pet bowl:190,Leash:245,Pet brush:180,Cat litter 5 kg:460,Pet bed:890,Chew toy:165,Dog collar:185,Bird seed 1 kg:155',
  'piece|Cotton saree:950,Silk saree:3900,Kurta:780,Dupatta:385,Shawl:620,Dhoti:525,Blouse:440,Salwar set:1350,Waistcoat:1650,Saree cover:115',
  'metre|Cotton fabric:150,Linen:320,Denim:295,Rayon:180,Silk fabric:680,Velvet:350,Chiffon:220,Jute fabric:155,Canvas:260,Poplin:160',
  'piece|T-shirt:350,Shirt:750,Jeans:1250,Trousers:990,Hoodie:1050,Skirt:690,Dress:1190,Jacket:1650,Shorts:460,Sweater:850',
  'pair|Sandals:495,Trainers:1350,School shoes:750,Slippers:240,Safety shoes:1450,Formal shoes:1900,Flats:550,Boots:1950,Socks:95,Kolhapuri sandals:850',
  'unit|Earrings:235,Bead necklace:365,Bangle set:280,Anklet pair:320,Bracelet:195,Pendant:250,Brooch:145,Hair pin:85,Beaded ring:120,Choker:370',
  'piece|Clay pot:180,Wall hanging:390,Painted bowl:250,Jute tote:290,Woven mat:395,Cane basket:350,Wooden tray:485,Clay vase:310,Carved box:430,Bamboo lamp:580',
  'unit|Cricket bat:1150,Cricket ball:180,Football:650,Badminton racket:690,Skipping rope:135,Yoga mat:590,Tennis ball:90,Stump set:490,Basketball:720,Shuttle tube:485',
  'unit|Chess set:430,Ludo:190,Carrom board:1150,Jigsaw puzzle:285,Building blocks:690,Model train:940,Playing cards:125,Word game:380,Toy car:245,Soft toy:475',
  'plant|Tulsi:45,Jasmine sapling:110,Rose sapling:135,Mango sapling:240,Neem sapling:85,Money plant:95,Aloe:70,Basil:60,Hibiscus:120,Guava sapling:180',
  'unit|Sickle:215,Spade:475,Hoe:340,Hand fork:235,Rake:390,Shears:445,Pruner:280,Shovel:520,Trowel:150,Watering can:290',
  'unit|Drip line 10 m:280,Emitter set:120,Filter:680,Pressure gauge:345,Pipe roll:1200,Sprinkler head:195,Valve:230,End cap:25,Hose reel:890,Timer:1250',
  'unit|Air filter:340,Oil filter:260,Wiper blade:320,Spark plug:185,Headlamp:880,Fuse kit:115,Brake pad set:780,Clutch cable:265,Car mat set:820,Mirror:690',
  'unit|Cycle chain:295,Bell:95,Cycle tyre:590,Cycle tube:165,Pedal set:320,Rear light:260,Bicycle lock:275,Seat:470,Hand pump:380,Brake lever:150',
  'unit|Detergent 1 kg:160,Floor cleaner 1 L:145,Mop:325,Broom:120,Dustpan:75,Scrubber:35,Bin liner roll:85,Dish liquid 500 ml:110,Glass cleaner:130,Sponge:25',
  'pack|Sunflower oil 1 L:150,Basmati rice 5 kg:560,Cereal 500 g:245,Coffee 100 g:185,Biscuits 200 g:40,Bread 400 g:45,Jam 250 g:110,Juice 1 L:105,Pasta 500 g:95,Peanuts 500 g:90',
  'pack|Ramen:125,Nori sheets:310,Soy sauce:215,Miso paste:425,Olive oil:690,Pesto:390,Couscous:270,Salsa:280,Rice noodles:180,Kimchi:340',
  'copy|Used atlas:85,Used novel:110,Used textbook:125,Used dictionary:130,Used comic:55,Used exam guide:90,Used travel guide:120,Used memoir:135,Used cookbook:145,Used reference book:160',
  'unit|Refurbished laptop:18500,Used tablet:7400,Used desktop:12500,Used monitor:4900,Used camera:9200,Used printer:3500,Used phone:6400,Used speakers:1200,Used console:11500,Used scanner:2900',
  'pack|Clay lamps:80,Fairy lights:160,Rangoli colours:95,Paper lanterns:190,Torans:210,Festival flags:125,Wax candles:90,Gift envelopes:75,Flower strings:105,Decor ribbons:55',
  'jar|Mango pickle:110,Lime pickle:95,Garlic chutney:125,Chilli pickle:105,Peanut chutney:115,Mixed pickle:120,Coconut powder:135,Tamarind paste:90,Tomato chutney:115,Flax chutney:145',
  'kg|Loose moong:125,Loose masoor:110,Loose chana:92,Loose wheat:42,Loose rice:64,Loose dal:143,Loose rajma:150,Loose oats:135,Loose sugar:44,Loose millet:56',
]

export const departments = ranges.map((row) => {
  const [unit, list] = row.split('|')
  return list.split(',').map((entry) => {
    const [name, price] = entry.split(':')
    return { name, unit, paise: Number(price) * 100 }
  })
})
