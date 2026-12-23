-- The 17 categories from docs/PLAN.md. "Settled" follows the Status column there.
insert into public.categories (sort_order, name, slug, we_buy, we_reject, rule_settled) values
  (1, 'Cooking oil', 'cooking-oil', 'Cold-pressed oils', 'Refined and cheap commercial oils', true),
  (2, 'Rice', 'rice', 'Any variety and polish level, named truthfully on the pack', 'Undeclared mixing, added colour or coating', true),
  (3, 'Ghee', 'ghee', 'Pure ghee with a lab report', 'Blends or added vegetable fat', false),
  (4, 'Honey', 'honey', 'Pure honey with a lab report', 'Added sugar or syrup', false),
  (5, 'Pulses and grains', 'pulses-and-grains', 'Clean, unpolished or lightly polished, source known', 'Heavily polished, coated or coloured', false),
  (6, 'Pickles and snacks', 'pickles-and-snacks', 'Small-batch, full ingredient list', 'Undeclared additives or colours', false),
  (7, 'Millets and flours', 'millets-and-flours', 'Freshly milled, single ingredient, milling date known', 'Undeclared blends or additives', false),
  (8, 'Spices and masalas', 'spices-and-masalas', 'Whole or ground spices with a lab report', 'Artificial colours or fillers', false),
  (9, 'Jaggery', 'jaggery', 'Traditionally made, no chemical whitening', 'Added sugar, colour or bleaching agents', false),
  (10, 'Nuts and dry fruits', 'nuts-and-dry-fruits', 'Current crop, graded, source known', 'Old stock, artificial colour or polish', false),
  (11, 'Podis', 'podis', 'Small-batch, full ingredient list', 'Artificial colours, fillers or undeclared additives', false),
  (12, 'Traditional sweets', 'traditional-sweets', 'Made to order, with a tested shelf life longer than the delivery time', 'Vanaspati, artificial colours or no expiry date', false),
  (13, 'Vadiyalu and appadalu', 'vadiyalu-and-appadalu', 'Hygienically dried, full ingredient list', 'Undeclared additives, damp or broken stock', false),
  (14, 'Tamarind and salt', 'tamarind-and-salt', 'Clean tamarind; sea or rock salt that meets food safety rules', 'Stones, dirt or added colour', false),
  (15, 'Ragi malt and health mixes', 'ragi-malt-and-health-mixes', 'Every ingredient and its share known', 'Hidden sugar or unproven health claims', false),
  (16, 'Tea and coffee', 'tea-and-coffee', 'Estate or region known, packing or roast date known', 'Added colour or undeclared chicory', false),
  (17, 'Coconut products', 'coconut-products', 'Dry coconut, coconut sugar and similar; coconut oil follows the cooking oil rule', 'Rancid stock, blends or added sugar', false);
