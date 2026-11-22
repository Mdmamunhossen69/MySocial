// Question bank for bot_19 Trivia Titan. Every answer is a stable, well-known fact.
// accept: lower-case words/phrases; an answer is correct when it contains ANY of them (as a word for ASCII, as text for Bengali).
// fun: an optional one-line extra shown with the answer.
const Q = (id, cat, qe, qb, ae, ab, accept, fe, fb) => ({ id, cat, q: { en: qe, bn: qb }, a: { en: ae, bn: ab }, accept, fun: fe ? { en: fe, bn: fb } : null });
export const TRIVIA = [
  Q('q-aus', 'geography', 'What is the capital city of Australia?', 'অস্ট্রেলিয়ার রাজধানী শহর কোনটি?', 'Canberra', 'ক্যানবেরা', ['canberra', 'ক্যানবেরা'], 'Many people guess Sydney, but Canberra was built as a compromise capital.', 'অনেকে সিডনি ভাবেন, কিন্তু ক্যানবেরা আপস-রাজধানী হিসেবে বানানো হয়েছিল।'),
  Q('q-ocean', 'geography', 'Which is the largest ocean on Earth?', 'পৃথিবীর বৃহত্তম মহাসাগর কোনটি?', 'The Pacific Ocean', 'প্রশান্ত মহাসাগর', ['pacific', 'প্রশান্ত'], 'It covers about a third of the planet\'s surface.', 'এটা পৃথিবীর পৃষ্ঠের প্রায় এক-তৃতীয়াংশ জুড়ে।'),
  Q('q-hex', 'math', 'How many sides does a hexagon have?', 'ষড়ভুজের কয়টি বাহু?', 'Six', 'ছয়টি', ['six', '6', 'ছয়', '৬'], 'Honeycomb cells are hexagons.', 'মৌচাকের ঘরগুলো ষড়ভুজ।'),
  Q('q-co2', 'science', 'Which gas do plants take in from the air for photosynthesis?', 'সালোকসংশ্লেষণের জন্য উদ্ভিদ বাতাস থেকে কোন গ্যাস নেয়?', 'Carbon dioxide', 'কার্বন ডাই-অক্সাইড', ['carbon dioxide', 'co2', 'co 2', 'কার্বন ডাই', 'কার্বন-ডাই'], 'They release oxygen in return.', 'বদলে তারা অক্সিজেন ছাড়ে।'),
  Q('q-dhaka', 'bangladesh', 'What is the capital of Bangladesh?', 'বাংলাদেশের রাজধানী কী?', 'Dhaka', 'ঢাকা', ['dhaka', 'dacca', 'ঢাকা'], null, null),
  Q('q-flower', 'bangladesh', 'What is the national flower of Bangladesh?', 'বাংলাদেশের জাতীয় ফুল কী?', 'The water lily (Shapla)', 'শাপলা', ['shapla', 'water lily', 'waterlily', 'শাপলা'], null, null),
  Q('q-tiger', 'bangladesh', 'Which animal is the national animal of Bangladesh?', 'বাংলাদেশের জাতীয় পশু কোনটি?', 'The Royal Bengal Tiger', 'রয়েল বেঙ্গল টাইগার', ['tiger', 'বাঘ', 'টাইগার'], 'The Sundarbans are its home.', 'সুন্দরবন এর বাসস্থান।'),
  Q('q-1971', 'bangladesh', 'In which year did Bangladesh win its independence?', 'বাংলাদেশ কত সালে স্বাধীনতা অর্জন করে?', '1971', '১৯৭১', ['1971', '১৯৭১'], null, null),
  Q('q-feb21', 'bangladesh', 'Which date is International Mother Language Day, linked to the Bengali Language Movement?', 'বাংলা ভাষা আন্দোলনের সঙ্গে জড়িত আন্তর্জাতিক মাতৃভাষা দিবস কত তারিখ?', '21 February', '২১ ফেব্রুয়ারি', ['21 february', 'february 21', '21 feb', '২১ ফেব্রুয়ারি', '২১শে ফেব্রুয়ারি', 'একুশে ফেব্রুয়ারি'], null, null),
  Q('q-sundarbans', 'bangladesh', 'Which famous mangrove forest is shared by Bangladesh and India?', 'বাংলাদেশ ও ভারতের মধ্যে বিস্তৃত বিখ্যাত ম্যানগ্রোভ বন কোনটি?', 'The Sundarbans', 'সুন্দরবন', ['sundarban', 'sundarbans', 'সুন্দরবন'], null, null),
  Q('q-coxs', 'bangladesh', 'Which Bangladeshi town is known for one of the world\'s longest natural sea beaches?', 'বিশ্বের অন্যতম দীর্ঘ প্রাকৃতিক সমুদ্রসৈকতের জন্য বিখ্যাত বাংলাদেশের শহর কোনটি?', 'Cox\'s Bazar', 'কক্সবাজার', ['cox', 'coxs', 'cox\'s', 'কক্সবাজার', 'কক্স'], null, null),
  Q('q-jupiter', 'space', 'Which is the largest planet in our solar system?', 'সৌরজগতের বৃহত্তম গ্রহ কোনটি?', 'Jupiter', 'বৃহস্পতি', ['jupiter', 'বৃহস্পতি'], null, null),
  Q('q-mars', 'space', 'Which planet is known as the Red Planet?', 'কোন গ্রহকে লাল গ্রহ বলা হয়?', 'Mars', 'মঙ্গল', ['mars', 'মঙ্গল'], 'Its red color comes from iron oxide.', 'এর লাল রং আয়রন অক্সাইডের জন্য।'),
  Q('q-moon', 'space', 'What is Earth\'s only natural satellite?', 'পৃথিবীর একমাত্র প্রাকৃতিক উপগ্রহ কী?', 'The Moon', 'চাঁদ', ['moon', 'চাঁদ'], null, null),
  Q('q-closest', 'space', 'Which planet is closest to the Sun?', 'সূর্যের সবচেয়ে কাছের গ্রহ কোনটি?', 'Mercury', 'বুধ', ['mercury', 'বুধ'], null, null),
  Q('q-h2o', 'science', 'What is the common name for H2O?', 'H2O-র সাধারণ নাম কী?', 'Water', 'পানি', ['water', 'পানি', 'জল'], null, null),
  Q('q-gold', 'science', 'What is the chemical symbol for gold?', 'সোনার রাসায়নিক প্রতীক কী?', 'Au', 'Au (অরাম)', ['au'], 'It comes from the Latin word "aurum".', 'এটা ল্যাটিন "aurum" শব্দ থেকে।'),
  Q('q-diamond', 'science', 'What is the hardest natural substance?', 'প্রাকৃতিক সবচেয়ে কঠিন পদার্থ কোনটি?', 'Diamond', 'হীরা', ['diamond', 'হীরা', 'হীরক'], null, null),
  Q('q-bones', 'science', 'How many bones does an adult human body have?', 'প্রাপ্তবয়স্ক মানুষের শরীরে কয়টি হাড় থাকে?', '206', '২০৬টি', ['206', '২০৬'], 'Babies are born with more, which fuse as they grow.', 'শিশুরা আরও বেশি নিয়ে জন্মায়, বড় হতে হতে কিছু জোড়া লাগে।'),
  Q('q-nitrogen', 'science', 'Which gas makes up most of Earth\'s air?', 'পৃথিবীর বাতাসের সিংহভাগ কোন গ্যাস?', 'Nitrogen (about 78 percent)', 'নাইট্রোজেন (প্রায় ৭৮ শতাংশ)', ['nitrogen', 'নাইট্রোজেন'], null, null),
  Q('q-heart', 'science', 'Which organ pumps blood around the body?', 'কোন অঙ্গ শরীরে রক্ত পাম্প করে?', 'The heart', 'হৃৎপিণ্ড', ['heart', 'হৃৎপিণ্ড', 'হার্ট', 'হৃদপিণ্ড'], null, null),
  Q('q-boil', 'science', 'At sea level, at what temperature in Celsius does water boil?', 'সমুদ্রপৃষ্ঠে পানি কত ডিগ্রি সেলসিয়াসে ফোটে?', '100 degrees Celsius', '১০০ ডিগ্রি সেলসিয়াস', ['100', '১০০', 'hundred'], null, null),
  Q('q-octopus', 'animals', 'How many hearts does an octopus have?', 'অক্টোপাসের কয়টি হৃৎপিণ্ড?', 'Three', 'তিনটি', ['three', '3', 'তিন', '৩'], null, null),
  Q('q-whale', 'animals', 'What is the largest animal on Earth?', 'পৃথিবীর সবচেয়ে বড় প্রাণী কোনটি?', 'The blue whale', 'নীল তিমি', ['blue whale', 'whale', 'তিমি'], null, null),
  Q('q-cheetah', 'animals', 'Which is the fastest land animal?', 'স্থলের দ্রুততম প্রাণী কোনটি?', 'The cheetah', 'চিতা', ['cheetah', 'চিতা'], null, null),
  Q('q-spider', 'animals', 'How many legs does a spider have?', 'মাকড়সার কয়টি পা?', 'Eight', 'আটটি', ['eight', '8', 'আট', '৮'], null, null),
  Q('q-continents', 'geography', 'How many continents are there?', 'মহাদেশ কয়টি?', 'Seven', 'সাতটি', ['seven', '7', 'সাত', '৭'], null, null),
  Q('q-everest', 'geography', 'What is the highest mountain above sea level?', 'সমুদ্রপৃষ্ঠ থেকে সবচেয়ে উঁচু পর্বত কোনটি?', 'Mount Everest', 'মাউন্ট এভারেস্ট', ['everest', 'এভারেস্ট'], null, null),
  Q('q-japan', 'geography', 'What is the capital of Japan?', 'জাপানের রাজধানী কী?', 'Tokyo', 'টোকিও', ['tokyo', 'টোকিও', 'টোকিয়ো'], null, null),
  Q('q-canada', 'geography', 'What is the capital of Canada?', 'কানাডার রাজধানী কী?', 'Ottawa', 'অটোয়া', ['ottawa', 'অটোয়া', 'ওটাওয়া'], null, null),
  Q('q-russia', 'geography', 'Which is the largest country by area?', 'আয়তনে বৃহত্তম দেশ কোনটি?', 'Russia', 'রাশিয়া', ['russia', 'রাশিয়া'], null, null),
  Q('q-sahara', 'geography', 'The Sahara is the world\'s largest hot desert. On which continent is it?', 'সাহারা বিশ্বের বৃহত্তম উষ্ণ মরুভূমি। এটি কোন মহাদেশে?', 'Africa', 'আফ্রিকা', ['africa', 'আফ্রিকা'], null, null),
  Q('q-rainbow', 'science', 'How many colors are traditionally counted in a rainbow?', 'রামধনুতে প্রচলিতভাবে কয়টি রং গণা হয়?', 'Seven', 'সাতটি', ['seven', '7', 'সাত', '৭'], null, null),
  Q('q-shakes', 'culture', 'Who wrote the play "Romeo and Juliet"?', '"রোমিও অ্যান্ড জুলিয়েট" নাটকটি কে লিখেছেন?', 'William Shakespeare', 'উইলিয়াম শেক্সপিয়র', ['shakespeare', 'শেক্সপিয়র', 'শেক্সপীয়র'], null, null),
  Q('q-tagore', 'culture', 'Who wrote the song "Amar Shonar Bangla", the national anthem of Bangladesh?', 'বাংলাদেশের জাতীয় সংগীত "আমার সোনার বাংলা" কে লিখেছেন?', 'Rabindranath Tagore', 'রবীন্দ্রনাথ ঠাকুর', ['tagore', 'rabindranath', 'রবীন্দ্রনাথ', 'রবীন্দ্র'], 'He won the Nobel Prize in Literature in 1913.', 'তিনি ১৯১৩ সালে সাহিত্যে নোবেল পুরস্কার পান।'),
  Q('q-yen', 'culture', 'What is the currency of Japan?', 'জাপানের মুদ্রার নাম কী?', 'The yen', 'ইয়েন', ['yen', 'ইয়েন'], null, null),
  Q('q-prime', 'math', 'What is the smallest prime number?', 'ক্ষুদ্রতম মৌলিক সংখ্যা কত?', 'Two', '২', ['two', '2', 'দুই', '২'], 'It is also the only even prime.', 'এটাই একমাত্র জোড় মৌলিক সংখ্যা।'),
  Q('q-144', 'math', 'What is the square root of 144?', '১৪৪-এর বর্গমূল কত?', '12', '১২', ['12', '১২', 'twelve', 'বারো'], null, null),
  Q('q-leap', 'math', 'How many days are there in a leap year?', 'অধিবর্ষে কত দিন থাকে?', '366', '৩৬৬', ['366', '৩৬৬'], null, null),
  Q('q-triangle', 'math', 'How many degrees do the angles of a triangle add up to?', 'ত্রিভুজের তিন কোণের সমষ্টি কত ডিগ্রি?', '180 degrees', '১৮০ ডিগ্রি', ['180', '১৮০'], null, null),
  Q('q-binary', 'tech', 'Binary uses only two digits. Which are they?', 'বাইনারিতে মাত্র দুটি অঙ্ক ব্যবহার হয়। সেগুলো কী?', '0 and 1', '০ আর ১', ['0 and 1', '1 and 0', '0 1', '০ ও ১', '০ আর ১', '০ এবং ১', 'zero and one', 'zero one'], null, null),
  Q('q-html', 'tech', 'What does the "HT" in HTML stand for?', 'HTML-এর "HT" কিসের সংক্ষেপ?', 'HyperText', 'হাইপারটেক্সট', ['hypertext', 'hyper text', 'হাইপারটেক্সট', 'হাইপার টেক্সট'], null, null),
  Q('q-football', 'sports', 'How many players from one team are on the field in a football (soccer) match?', 'ফুটবল ম্যাচে এক দলের কয়জন খেলোয়াড় মাঠে থাকে?', 'Eleven', 'এগারো জন', ['eleven', '11', 'এগারো', '১১'], null, null),
  Q('q-olympic', 'sports', 'How many rings are in the Olympic symbol?', 'অলিম্পিক প্রতীকে কয়টি বৃত্ত?', 'Five', 'পাঁচটি', ['five', '5', 'পাঁচ', '৫'], null, null),
  Q('q-chess', 'sports', 'How many pieces does each player start with in chess?', 'দাবায় প্রতিটি খেলোয়াড় কয়টি ঘুঁটি নিয়ে শুরু করে?', 'Sixteen', 'ষোলোটি', ['sixteen', '16', 'ষোল', '১৬'], null, null),
  // ---- added in the final audit (G): every answer is a stable, well-known fact ----
  Q('q-france', 'geography', 'What is the capital city of France?', 'ফ্রান্সের রাজধানী শহর কোনটি?', 'Paris', 'প্যারিস', ['paris', 'প্যারিস'], null, null),
  Q('q-egypt', 'geography', 'What is the capital city of Egypt?', 'মিশরের রাজধানী শহর কোনটি?', 'Cairo', 'কায়রো', ['cairo', 'কায়রো'], null, null),
  Q('q-brazil', 'geography', 'What is the capital city of Brazil?', 'ব্রাজিলের রাজধানী শহর কোনটি?', 'Brasília', 'ব্রাসিলিয়া', ['brasilia', 'brasília', 'ব্রাসিলিয়া'], 'Many people guess Rio de Janeiro or São Paulo, but Brasília was built to be the capital.', 'অনেকে রিও ডি জেনেইরো বা সাও পাউলো ভাবেন, কিন্তু ব্রাসিলিয়া রাজধানী হিসেবেই গড়া হয়েছিল।'),
  Q('q-india', 'geography', 'What is the capital city of India?', 'ভারতের রাজধানী শহর কোনটি?', 'New Delhi', 'নয়াদিল্লি', ['new delhi', 'delhi', 'নয়াদিল্লি', 'নয়া দিল্লি', 'দিল্লি'], null, null),
  Q('q-nepal', 'geography', 'What is the capital city of Nepal?', 'নেপালের রাজধানী শহর কোনটি?', 'Kathmandu', 'কাঠমান্ডু', ['kathmandu', 'কাঠমান্ডু', 'কাঠমাণ্ডু'], null, null),
  Q('q-vatican', 'geography', 'Which is the smallest country in the world by area?', 'আয়তনে বিশ্বের সবচেয়ে ছোট দেশ কোনটি?', 'Vatican City', 'ভ্যাটিকান সিটি', ['vatican', 'ভ্যাটিকান'], 'It sits inside the city of Rome.', 'এটা রোম শহরের ভেতরেই অবস্থিত।'),
  Q('q-nucleus', 'science', 'What is the center of an atom called?', 'পরমাণুর কেন্দ্রকে কী বলে?', 'The nucleus', 'নিউক্লিয়াস', ['nucleus', 'নিউক্লিয়াস', 'নিউক্লিয়ার কেন্দ্র'], null, null),
  Q('q-vitd', 'science', 'Which vitamin can your skin make when it is in sunlight?', 'রোদে থাকলে ত্বক কোন ভিটামিন তৈরি করতে পারে?', 'Vitamin D', 'ভিটামিন ডি', ['vitamin d', 'ভিটামিন ডি', 'ভিটামিন-ডি'], null, null),
  Q('q-sodium', 'science', 'What is the chemical symbol for sodium?', 'সোডিয়ামের রাসায়নিক সংকেত কী?', 'Na', 'Na', ['na'], null, null),
  Q('q-gravity', 'science', 'What force pulls objects toward the Earth and keeps us on the ground?', 'কোন বল বস্তুকে পৃথিবীর দিকে টানে এবং আমাদের মাটিতে ধরে রাখে?', 'Gravity', 'মহাকর্ষ (অভিকর্ষ)', ['gravity', 'gravitation', 'মহাকর্ষ', 'অভিকর্ষ', 'মাধ্যাকর্ষণ'], null, null),
  Q('q-freeze', 'science', 'At sea level, at what temperature in Celsius does water freeze?', 'সমুদ্রপৃষ্ঠে পানি কত ডিগ্রি সেলসিয়াসে জমে বরফ হয়?', '0 degrees Celsius', '০ ডিগ্রি সেলসিয়াস', ['0', 'zero', '০', 'শূন্য'], null, null),
  Q('q-ostrich', 'animals', 'Which is the largest bird in the world?', 'বিশ্বের সবচেয়ে বড় পাখি কোনটি?', 'The ostrich', 'উটপাখি', ['ostrich', 'উটপাখি', 'উট পাখি'], 'It cannot fly, but it can run very fast.', 'এটা উড়তে পারে না, কিন্তু খুব জোরে দৌড়াতে পারে।'),
  Q('q-insect', 'animals', 'How many legs does an insect have?', 'একটি পতঙ্গের কয়টি পা?', 'Six', 'ছয়টি', ['six', '6', 'ছয়', '৬'], 'Spiders have eight, so they are not insects.', 'মাকড়সার আটটি, তাই ওরা পতঙ্গ নয়।'),
  Q('q-bat', 'animals', 'Which is the only mammal that can truly fly?', 'কোন স্তন্যপায়ী প্রাণী সত্যিকার অর্থে উড়তে পারে?', 'The bat', 'বাদুড়', ['bat', 'bats', 'বাদুড়', 'বাদুর'], 'A flying squirrel only glides.', 'উড়ুক্কু কাঠবিড়ালি শুধু ভেসে চলে।'),
  Q('q-octagon', 'math', 'How many sides does an octagon have?', 'অষ্টভুজের কয়টি বাহু?', 'Eight', 'আটটি', ['eight', '8', 'আট', '৮'], 'A stop sign is usually an octagon.', 'স্টপ সাইন সাধারণত অষ্টভুজ হয়।'),
  Q('q-minutes', 'math', 'How many minutes are there in one day?', 'একদিনে কত মিনিট?', '1,440', '১,৪৪০', ['1440', '1,440', '১৪৪০', '১,৪৪০'], 'That is 24 hours times 60 minutes.', '২৪ ঘণ্টা গুণ ৬০ মিনিট।'),
  Q('q-usb', 'tech', 'What does "USB" stand for?', '"USB"-এর পূর্ণরূপ কী?', 'Universal Serial Bus', 'ইউনিভার্সাল সিরিয়াল বাস', ['universal serial bus', 'ইউনিভার্সাল সিরিয়াল বাস'], null, null),
  Q('q-cpu', 'tech', 'What does "CPU" stand for?', '"CPU"-এর পূর্ণরূপ কী?', 'Central Processing Unit', 'সেন্ট্রাল প্রসেসিং ইউনিট', ['central processing unit', 'সেন্ট্রাল প্রসেসিং ইউনিট'], 'It is often called the brain of a computer.', 'একে প্রায়ই কম্পিউটারের মস্তিষ্ক বলা হয়।'),
  Q('q-fruit', 'bangladesh', 'Which fruit is the national fruit of Bangladesh?', 'বাংলাদেশের জাতীয় ফল কোনটি?', 'The jackfruit', 'কাঁঠাল', ['jackfruit', 'jack fruit', 'কাঁঠাল', 'কাঠাল'], null, null),
  Q('q-bird', 'bangladesh', 'Which bird is the national bird of Bangladesh?', 'বাংলাদেশের জাতীয় পাখি কোনটি?', 'The Oriental magpie-robin (Doyel)', 'দোয়েল', ['doyel', 'dayel', 'magpie-robin', 'magpie robin', 'দোয়েল'], null, null),
  Q('q-taka', 'bangladesh', 'What is the currency of Bangladesh?', 'বাংলাদেশের মুদ্রার নাম কী?', 'The Taka', 'টাকা', ['taka', 'টাকা'], null, null),
  Q('q-victory', 'bangladesh', 'On which date is Victory Day of Bangladesh celebrated?', 'বাংলাদেশের বিজয় দিবস কত তারিখে পালিত হয়?', '16 December', '১৬ ডিসেম্বর', ['16 december', 'december 16', '16 dec', '১৬ ডিসেম্বর'], null, null),
  Q('q-26mar', 'bangladesh', 'On which date is Independence Day of Bangladesh celebrated?', 'বাংলাদেশের স্বাধীনতা দিবস কত তারিখে পালিত হয়?', '26 March', '২৬ মার্চ', ['26 march', 'march 26', '26 mar', '২৬ মার্চ'], null, null),
];
export const TRIVIA_BY_ID = new Map(TRIVIA.map((q) => [q.id, q]));
export const TRIVIA_CATS = ['geography', 'bangladesh', 'science', 'space', 'animals', 'math', 'tech', 'sports', 'culture'];

// Is `text` a correct answer to `q`? Short ASCII accept-words must match whole words ("6" must not match "16").
const NEG_BEFORE = /(^| )(not|never|isn't|isnt|wasn't|wont|won't|cannot|can't|nor|neither)( [^ ]+){0,2} $/;
const NEG_AFTER_BN = /^ ?(নয়|নয়|নহে|না|নেই)( |$)/;
const HEDGE = /( or | nor | নাকি | অথবা | কিংবা | বা )/;
const escRe = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Is `text` a correct answer to `q`? Short ASCII accept-words must match whole words ("6" must not match "16").
// An answer that is negated ("not Paris", "ঢাকা নয়") or that hedges between choices ("Paris or London") is NOT correct.
export function checkAnswer(q, text) {
  const t = ` ${String(text || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^\p{L}\p{M}\p{N}\s.+\-']/gu, ' ').replace(/\s+/g, ' ').trim()} `;
  if (HEDGE.test(t)) return false;
  return q.accept.some((w) => {
    const ascii = /^[\x00-\x7f]+$/.test(w);
    const re = ascii ? new RegExp(`(^| )${escRe(w)}${w.length > 4 ? '(s|es)?' : ''}(?= |$)`, 'g') : new RegExp(escRe(w), 'g');
    let m;
    while ((m = re.exec(t))) {
      const start = m.index + (ascii && m[1] ? m[1].length : 0);
      const before = t.slice(0, start); const after = t.slice(start + w.length);
      if (NEG_BEFORE.test(before)) continue;
      if (NEG_AFTER_BN.test(after)) continue;
      if (!ascii && /(^| )(না|নয়) $/.test(before)) continue;
      return true;
    }
    return false;
  });
}
