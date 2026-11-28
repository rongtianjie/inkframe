/* =========================================================
   Field Notes · 在路上
   Static editorial journal — data, rendering, routing, favorites.
   ========================================================= */

(function () {
  "use strict";

  /* ----------------------------- Data ----------------------------- */

  const STORIES = [
    {
      slug: "kyoto",
      num: "01",
      category: "城市",
      title: "在京都，把时间交给小巷。",
      featuredTitle: ["在京都，", "把时间交给小巷。"],
      deck: "沿着石板路慢慢走，直到与生活不期而遇。",
      excerpt: "雨落在八坂通的石板上，路灯还亮着。京都教会我的第一件事，是不要赶路。",
      place: "日本 · 京都",
      placeChar: "京都",
      coords: "35°00′N 135°46′E",
      date: "2026.08.28",
      readTime: "5 分钟",
      image: "assets/img/kyoto.jpg",
      imgW: 1800,
      imgH: 1200,
      imageAlt: "清晨的八坂通，石板路通向八坂之塔，街边的木灯笼还亮着",
      heroCaption: "八坂通清早，灯笼还没熄。摄影：Basile Morin / Wikimedia Commons，CC BY-SA 4.0，已裁切。",
      keywords: "京都 关西 日本 八坂 八坂之塔 清水寺 二年坂 宁宁之道 石塀小路 建仁寺 南禅寺 鸭川 雨天 小巷 咖啡",
      tags: ["#京都", "#小巷", "#雨天", "#慢旅行"],
      notes: [
        { label: "什么时候", value: "避开正午；雨天的清晨最安静" },
        { label: "怎么走", value: "八坂通 → 二年坂 → 宁宁之道 → 石塀小路 → 建仁寺" },
        { label: "早起", value: "七点前到八坂通，游客最少" },
        { label: "吃什么", value: "喫茶店早餐、汤豆腐、锦市场的小摊" },
        { label: "交通", value: "市内巴士一日券，走路比坐车更好" }
      ],
      body: [
        { type: "p", text: "到京都的第二天，下了一整夜的雨。清晨六点，我从旅馆借了一把透明伞，沿着八坂通往上走。石板路被雨水洗得发亮，屋檐下那盏灯笼还亮着，八坂之塔就站在巷子尽头，像一个从不催人的老朋友。" },
        { type: "p", text: "来之前，我列了一张清单：清水寺、南禅寺、哲学之道、锦市场。真正走进去以后，清单很快失了效。二年坂的店铺还没开门，木门半掩着，店主在门内扫地。我站住看了一会儿，才发现自己已经很久没有这样看过一个人扫地。" },
        { type: "h2", text: "早晨七点，属于住在附近的人" },
        { type: "p", text: "七点前的八坂通，游客还没有来。穿校服的孩子从坡上跑下来，菜店把第一筐青菜摆到门口，扫地的水顺着石缝流进排水沟。我在一家开得很早的喫茶店坐下，点了一杯深烘咖啡和一份厚蛋三明治，听见邻桌两位老人讨论今天的天气。" },
        { type: "p", text: "那杯咖啡苦得很直接，配着窗外的雨，反而恰到好处。后来我每天都去，第三天老板娘终于认出我，指了指靠窗的位置，说了一串我没听懂的话。我猜她的意思是：今天也坐这里吧。" },
        { type: "quote", text: "旅行里最好的部分，往往不在计划里，而在计划失效之后。" },
        { type: "h2", text: "把地图折起来" },
        { type: "p", text: "吃完早饭，我把地图折起来，从八坂神社往北，一路走进宁宁之道、石塀小路，再拐进建仁寺。院子里几乎没有别人，雨水沿着瓦当一线线落下来，打在青苔上，声音很轻。我在廊下坐了半个小时，什么也没做。" },
        { type: "p", text: "下午雨停了，我搭公交去南禅寺。水路阁的红砖在树影里格外安静，几个学生坐在桥洞下写生。回程时在下鸭神社附近下车，沿着糺之森的步道走了一段，树很高，光被切成一片一片落在脚边。" },
        { type: "figure", src: "assets/img/kyoto-lane.jpg", width: 1200, height: 900, alt: "雨中撑伞的人走在京都的老街上，两旁是木质町屋", caption: "二年坂的雨，落得很慢。" },
        { type: "h2", text: "晚饭要吃得慢一点" },
        { type: "p", text: "京都不适合匆忙的晚饭。第一天我赶着去吃一家要排队的寿喜烧，吃完只记得排队。后来学乖了，去锦市场旁边的小店点一份汤豆腐，配一小壶温过的清酒，慢慢吃完，再沿着鸭川走回住处。" },
        { type: "p", text: "鸭川边总有人。跑步的、弹吉他的、并肩坐着不说话的。河水很浅，月光落上去，被水流揉成碎片。" },
        { type: "p", text: "离开京都那天，我没有再打开那张清单。我想，下一次来，也不会再列了。这座城市的正确打开方式，大概是把自己交给巷子，交给雨，交给一段没有目的地的步行。" }
      ]
    },
    {
      slug: "lisbon",
      num: "02",
      category: "城市",
      title: "里斯本，把日子过成斜坡。",
      featuredTitle: ["里斯本，", "把日子过成斜坡。"],
      deck: "在这座建在七座山上的城市，所有路都向上，所有风景都在转弯处。",
      excerpt: "28 路电车挤满了人，可我更愿意用脚。上坡、下坡、再上坡，里斯本把日子过成了一道斜坡。",
      place: "葡萄牙 · 里斯本",
      placeChar: "里斯本",
      coords: "38°43′N 9°08′W",
      date: "2026.07.14",
      readTime: "6 分钟",
      image: "assets/img/lisbon.jpg",
      imgW: 1200,
      imgH: 799,
      imageAlt: "里斯本粉红街的彩色建筑与拱门，路面被涂成粉色",
      heroCaption: "粉红街的下午，雨刚停。",
      keywords: "里斯本 葡萄牙 阿尔法玛 28路 电车 粉红街 贝伦 蛋挞 法多 观景台 特茹河",
      tags: ["#里斯本", "#斜坡", "#电车", "#法多"],
      notes: [
        { label: "交通", value: "24 小时交通卡 6.8 欧，地铁、电车、升降机通用" },
        { label: "看风景", value: "太阳门观景台、圣佩德罗·德·阿尔坎塔拉" },
        { label: "吃什么", value: "烤沙丁鱼、蒜香虾、贝伦蛋挞" },
        { label: "小心", value: "28 路电车上扒手多，背包一定前背" },
        { label: "穿什么", value: "一双好走的鞋，比什么都重要" }
      ],
      body: [
        { type: "p", text: "到里斯本的第一天，我在阿尔法玛迷了路。手机地图显示我离住处只有四百米，但那四百米是垂直的。拖着箱子上坡时，一位老太太从窗口探出头，冲我喊了一句话，然后指了指旁边更陡的台阶。我笑着说谢谢，她也笑了。" },
        { type: "p", text: "后来我明白，这就是里斯本。它不打算让你舒服地抵达，它要你在上坡喘气的时候，抬头看见一面铺满瓷砖的墙。" },
        { type: "h2", text: "28 路电车与它的替代方案" },
        { type: "p", text: "所有人都劝我去坐 28 路。我在起点站看见排队的人绕了半个街区，于是转身走进旁边的巷子。事实证明这是这次旅行最好的决定。电车从身边经过时，我可以摸到它黄色的车身；更多的时候，我听见它在斜坡上发出哐当哐当的声音，从头顶的街道传来。" },
        { type: "p", text: "从圣乔治城堡往下看，特茹河铺开成一片银色，红屋顶一层层堆到水边。太阳门观景台上，一个年轻人抱着吉他唱法多，唱到一半停下来喝啤酒。没有人鼓掌，大家只是继续看河。" },
        { type: "quote", text: "Saudade 这个词没法准确翻译。大概意思是：我知道你不在，但我还是为你留了一个位置。" },
        { type: "h2", text: "粉红街的拐角，吃一顿很晚的晚饭" },
        { type: "p", text: "粉红街白天看起来有点疲倦，到了晚上才慢慢醒来。我挑了一家门口只有五张桌子的小馆子，点烤沙丁鱼和绿葡萄酒。邻桌是一对刚下班的护士，聊着聊着把菜单递给我，推荐我加一份蒜香虾。" },
        { type: "p", text: "晚饭吃到十一点，街上的人反而更多了。有人坐在台阶上喝酒，有人推着自行车经过。里斯本的夜晚没有结束的信号，只有早点回家和再坐一会儿之间的选择。" },
        { type: "h2", text: "第二天，去贝伦" },
        { type: "p", text: "第二天早上坐电车去贝伦。热罗尼莫斯修道院的回廊像一本石头做的书，光从拱门里落下来，把每个人的影子都拉得很长。出门右转，蛋挞店的队伍已经排到了街角，我买了两个，站在海边吃完。酥皮掉了一手，甜得有点过分，但没人会觉得这有什么问题。" },
        { type: "p", text: "回程时我特意在阿尔坎塔拉下车，沿着河走了一段。风很大，远处的 4月25日大桥像一条红色的线。几个钓鱼的人把鱼竿架在栏杆上，人在旁边晒太阳。" },
        { type: "p", text: "里斯本不是一个让人一见钟情的城市。它有点旧，有点吵，坡陡得让人怀疑人生。但住上几天，那些上坡下坡会变成一种节奏。你会开始慢一点，开始在路上停下来喝一杯，开始接受：抵达本来就不该那么容易。" }
      ]
    },
    {
      slug: "dali",
      num: "03",
      category: "山野",
      title: "大理的云，走得比风慢。",
      featuredTitle: ["大理的云，", "走得比风慢。"],
      deck: "苍山十九峰，洱海一片水。这里的日子没有闹钟。",
      excerpt: "在才村醒来，云压得很低，苍山还没露出轮廓。我忽然觉得，大理的时间是按云算的。",
      place: "云南 · 大理",
      placeChar: "大理",
      coords: "25°36′N 100°16′E",
      date: "2026.06.30",
      readTime: "7 分钟",
      image: "assets/img/erhai.jpg",
      imgW: 1500,
      imgH: 1125,
      imageAlt: "洱海边的一棵树，湖面闪着光，远处是苍山的轮廓",
      heroCaption: "洱海边的下午，光落在水面上。摄影：Mx. Granger / Wikimedia Commons，CC0。",
      keywords: "大理 云南 洱海 苍山 才村 喜洲 双廊 挖色 寂照庵 古城 骑行 白族",
      tags: ["#大理", "#洱海", "#骑行", "#白族院子"],
      notes: [
        { label: "住哪里", value: "才村或龙龛码头，安静且近海" },
        { label: "怎么行", value: "租自行车或电动车，骑环海西路" },
        { label: "吃什么", value: "喜洲粑粑、酸辣鱼、乳扇、梅子酒" },
        { label: "去庵里", value: "寂照庵 11:30 素面，需爬一段坡" },
        { label: "注意", value: "高原紫外线强，旺季提前订房" }
      ],
      body: [
        { type: "p", text: "到大理的第一晚，我住在才村的一间白族老院子里。房东阿姨把钥匙递给我，说了一句“慢慢住”，就端着一盆花去院子里浇水了。那三个字后来成了我整个星期的节奏。" },
        { type: "p", text: "第二天五点半醒，天还没亮。我骑车去洱海生态廊道看日出。云压得很低，苍山的轮廓若隐若现，洱海像一块没有打磨完的玉。有人在栈道上遛狗，有人支着三脚架等光，更多人只是坐在长椅上发呆。" },
        { type: "h2", text: "环海西路，适合骑一辆不太快的车" },
        { type: "p", text: "大理最好的交通方式是自行车，而且最好是一辆不太快的车。从才村出发，沿环海西路往北，左手是洱海，右手是村庄。经过马久邑、双廊、挖色，湖面一直在变颜色，从灰蓝到青绿，再到傍晚的暖金。" },
        { type: "p", text: "中午在喜洲吃午饭。喜洲粑粑要趁热，甜的玫瑰馅和咸的肉馅各来一个。吃完在古镇里走，白族院子的照壁写着“清白传家”，门楼上雕着花鸟。一个晒太阳的老爷爷问我从哪里来，我说杭州，他点点头，说：“好地方，有西湖。我们这里有洱海。”" },
        { type: "quote", text: "大理的好，不是让你看到什么，而是让你终于什么都不想看。" },
        { type: "h2", text: "寂照庵的多肉与一碗素面" },
        { type: "p", text: "去寂照庵那天，山里下着小雨。沿着石阶往上走，两边是多肉和绣球，整个庵堂像被谁细心收拾过。十一点半，素面开饭，队伍排得很长，大家安安静静地端着碗，坐在廊下吃。" },
        { type: "p", text: "面很简单，香菇、青菜、一点辣子。吃完洗碗，水是凉的，手却暖起来。庵里有一只猫，躺在垫子上不肯动，游客轮流给它拍照，它连眼睛都不睁。" },
        { type: "h2", text: "晚上八点，古城刚刚好" },
        { type: "p", text: "晚上去大理古城。人民路上有卖手冲咖啡的、卖旧书的、弹手鼓的。人来人往，但不吵。我在一家小酒馆坐下，点了一杯梅子酒，听老板讲他从北京搬来的故事。他说，刚来那年也不习惯，后来发现，大理不要求你成功，只要求你活着。" },
        { type: "p", text: "离开那天，房东阿姨塞给我一袋自己晒的梅子。我说下次还来，她说好，院子给你留着。车开出才村的时候，云还是那么低，苍山终于露出来一点轮廓。我忽然有点舍不得，但更多的是安心：知道有一个地方，会一直这样慢。" }
      ]
    },
    {
      slug: "siguniang",
      num: "04",
      category: "山野",
      title: "在四姑娘山，听见雪落下来。",
      featuredTitle: ["在四姑娘山，", "听见雪落下来。"],
      deck: "幺妹峰在云里，长坪沟在脚下。高原会让人变得很诚实。",
      excerpt: "海拔三千二，走两步就要停一下。可当雪落在冲锋衣上，我忽然不想再赶任何路。",
      place: "四川 · 阿坝",
      placeChar: "四姑娘山",
      coords: "31°06′N 102°54′E",
      date: "2026.05.19",
      readTime: "8 分钟",
      image: "assets/img/siguniang.jpg",
      imgW: 1400,
      imgH: 934,
      imageAlt: "四姑娘山一带的雪山主峰，山脊覆盖着积雪",
      heroCaption: "雪线之上，云在脚下。",
      keywords: "四姑娘山 四川 阿坝 日隆 幺妹峰 双桥沟 长坪沟 徒步 高原 雪山 星空",
      tags: ["#四姑娘山", "#雪山", "#徒步", "#高原"],
      notes: [
        { label: "海拔", value: "日隆镇约 3200m，长坪沟徒步最高约 3800m" },
        { label: "高反", value: "第一天不洗澡、不剧烈运动，备葡萄糖" },
        { label: "交通", value: "成都茶店子客运站—小金，或包车" },
        { label: "门票", value: "双桥沟、长坪沟分别购票，含观光车" },
        { label: "装备", value: "冲锋衣、防晒、墨镜、登山杖" }
      ],
      body: [
        { type: "p", text: "从成都出发，车过映秀，山就开始变大。到日隆镇已经是下午，海拔三千二，下车走了两步，太阳穴突突地跳。客栈老板递来一杯红景天水，说：“今天别洗澡，早点睡。”" },
        { type: "p", text: "第二天早上七点，天还没完全亮，我裹着冲锋衣站在院子里。云层裂开一条缝，幺妹峰的尖顶露出来，金色的雪从顶端往下铺。院子里所有的人同时安静了，只有快门声。" },
        { type: "h2", text: "双桥沟，坐车进去，走回来" },
        { type: "p", text: "双桥沟是三条沟里最轻松的一条，观光车把游客送到最里面，再一站一站往回走。红杉林、布达拉峰、四姑娜措，每个名字都直白得像藏语里的路标。我在牛棚子站下车，沿着栈道走了两公里，风把经幡吹得啪啪响。" },
        { type: "p", text: "中午在沟口吃藏面，汤很烫，配一壶酥油茶。邻桌的向导说，四姑娘山一年只有一百多天能看到幺妹峰的全貌。“你们运气好。”他说。我不知道该不该相信运气，但那一刻，我确实觉得被山允许了。" },
        { type: "quote", text: "山不回答你的问题，它只是让你知道，问题可以暂时放下。" },
        { type: "h2", text: "长坪沟，走到腿软为止" },
        { type: "p", text: "长坪沟适合徒步。从喇嘛寺出发，前半段是栈道，后半段是马道和泥路。我租了一匹马，骑到枯树滩，然后下马自己走。海拔三千米以上，每走十步就要停下来喘气，但停下来的时候，看到的风景更清楚：雪山、溪水、被雷劈倒的枯树，还有远处吃草的牦牛。" },
        { type: "p", text: "下午下起了小雪。雪粒不大，落在冲锋衣上很快就化了。我坐在一段倒木上，吃了一块巧克力，听见雪落在松针上的声音。那声音很轻，几乎不存在，但当你安静下来，它就填满了整座山谷。" },
        { type: "figure", src: "assets/img/siguniang-ridge.jpg", width: 1300, height: 869, alt: "云层之下的雪山山脊，雪与深色的森林交错", caption: "雪线之上，山脊像一条安静的线。" },
        { type: "h2", text: "夜晚，星空与高反" },
        { type: "p", text: "晚上镇子停电了半小时。大家搬着椅子坐在院子里，抬头就是银河。高原的星星密得不像话，像有人把一袋盐撒在了黑布上。一个广东来的女孩说她头疼得厉害，向导让她别抬头太久，她笑着说：“那我躺着看。”" },
        { type: "p", text: "那晚我睡得不好，凌晨三点醒来，心跳得很快。喝了水，慢慢呼吸，窗外月光照在雪山上。那一刻有一点害怕，也有一点清醒：人在高原上，会突然明白身体的边界在哪里。" },
        { type: "p", text: "回成都的路上，我把车窗摇下来一点，让冷空气进来。四姑娘山在后视镜里越变越小，最后只剩一个白色的尖。我想，下一次还会来，但会走慢一点，少带一点东西，多留一天。" }
      ]
    },
    {
      slug: "cinque-terre",
      num: "05",
      category: "海边",
      title: "五渔村，把日落收进衣兜。",
      featuredTitle: ["五渔村，", "把日落收进衣兜。"],
      deck: "五个挂在悬崖上的村子，一条被海浪声填满的铁路。",
      excerpt: "马纳罗拉的灯一盏盏亮起来，海面变成深蓝色。我坐在礁石上，觉得口袋里的时间终于够用了。",
      place: "意大利 · 利古里亚",
      placeChar: "五渔村",
      coords: "44°06′N 9°43′E",
      date: "2026.04.27",
      readTime: "6 分钟",
      image: "assets/img/cinque.jpg",
      imgW: 1300,
      imgH: 866,
      imageAlt: "马纳罗拉五彩的房子立在悬崖上，海水是通透的蓝绿色",
      heroCaption: "马纳罗拉的下午，海是透亮的。",
      keywords: "五渔村 意大利 利古里亚 马纳罗拉 韦尔纳扎 蒙特罗索 科尔尼利亚 里奥马焦雷 日落 徒步 柠檬",
      tags: ["#五渔村", "#地中海", "#日落", "#徒步"],
      notes: [
        { label: "交通", value: "五渔村卡含区域火车与步道，最省心" },
        { label: "住哪里", value: "里奥马焦雷或蒙特罗索，行李少更好" },
        { label: "吃什么", value: "海鲜意面、佛卡夏、柠檬冰淇淋、白葡萄酒" },
        { label: "步道", value: "蓝色小径部分路段常封闭，出发前查官网" },
        { label: "看点", value: "日落前 40 分钟去观景台占位" }
      ],
      body: [
        { type: "p", text: "从热那亚坐区域火车去五渔村，车窗右边一直是海。隧道一个接一个，每次钻出隧道，海就换一种蓝。四十分钟后，我在里奥马焦雷下车，空气里有盐、柠檬和柴油混在一起的味道。" },
        { type: "p", text: "五个村子像五颗钉子，钉在利古里亚海岸的悬崖上。火车是这里最靠谱的交通方式，村子之间只有几分钟车程，走路则要翻山。我买了一张两日卡，决定把五个村子都看一遍，但不赶时间。" },
        { type: "h2", text: "马纳罗拉，等一场日落" },
        { type: "p", text: "下午三点到马纳罗拉，太阳还很高。我在港口边找了一块礁石坐下，看几个少年从岩石上跳水。水花炸开又落下，海面很快恢复原样。旁边一对老夫妻分吃一个柠檬冰淇淋，谁也没说话。" },
        { type: "p", text: "日落前一个小时，观景台上开始站满人。我提前占好了位置，把相机收进包里，只用眼睛看。灯一盏一盏亮起来，先是港口边的餐馆，再是半山腰的人家，最后整面悬崖都亮着。海变成深蓝色，船在光里轻轻晃。" },
        { type: "quote", text: "有些风景不需要拍下来。你只要记得，当时你舍得把相机放下。" },
        { type: "h2", text: "韦尔纳扎与那条没走完的步道" },
        { type: "p", text: "第二天从韦尔纳扎出发，想走著名的蓝色小径去蒙特罗索。走到入口才知道，部分路段还在封闭维修。我改走通往科尔尼利亚的上坡路，石阶很陡，两边是葡萄园和仙人掌。走到一半，一个当地大爷坐在墙头休息，冲我竖起大拇指，说：“Bravo, piano piano.”" },
        { type: "p", text: "慢慢来。我记住了这句话。后半程不再数还剩多少台阶，走累了就停，看海，看云，看别人家晾在窗外的床单。到科尔尼利亚时已经中午，村子在悬崖顶上，安静得像另一个时代。我在小广场吃了一块薄饼，喝了一杯白葡萄酒。" },
        { type: "p", text: "下午回到蒙特罗索，终于下了海。水很凉，浪不大，游出去十几米就能看见海底的石头。上岸时太阳正好，躺在沙滩上晒了半小时，什么也没想。" },
        { type: "h2", text: "离开时，口袋里多了一颗柠檬" },
        { type: "p", text: "最后一天，在里奥马焦雷的小店买了两颗柠檬。老板娘用纸包好，笑着说了句意大利语，大概意思是“带回去吧，这是我们这里的太阳”。我把柠檬放进背包侧袋，一路都能闻到香味。" },
        { type: "p", text: "回程的火车上，我又经过了那几个隧道。每次钻出隧道，海还是那么蓝。我想，五渔村的好，不是五个村子有多美，而是它们提醒你：日子可以过得很小，小到只剩海、灯、面包和一顿慢慢吃的晚饭。" }
      ]
    },
    {
      slug: "dongshan",
      num: "06",
      category: "海边",
      title: "在东山岛，等一艘船靠岸。",
      featuredTitle: ["在东山岛，", "等一艘船靠岸。"],
      deck: "闽南的海不急，风里有咸味，也有面线糊的香气。",
      excerpt: "傍晚的铜陵港，渔船一艘接一艘回来。我坐在防波堤上，看太阳掉进海里，忽然哪儿也不想去了。",
      place: "福建 · 漳州",
      placeChar: "东山岛",
      coords: "23°42′N 117°30′E",
      date: "2026.03.16",
      readTime: "5 分钟",
      image: "assets/img/dongshan.jpg",
      imgW: 1000,
      imgH: 1776,
      imageAlt: "落日下的渔港，几艘小船停在水面上，天空是金色的",
      heroCaption: "铜陵港的傍晚，船在金色里慢慢靠岸。",
      keywords: "东山岛 福建 漳州 铜陵 南门湾 苏峰山 金銮湾 澳角村 渔港 日出 面线糊 电动车",
      tags: ["#东山岛", "#闽南", "#渔港", "#日出"],
      notes: [
        { label: "交通", value: "动车到云霄站，转公交或打车约 1 小时" },
        { label: "住哪里", value: "铜陵镇南门湾附近，步行就能看海" },
        { label: "怎么行", value: "租电动车约 60 元/天，记得戴头盔" },
        { label: "吃什么", value: "面线糊、小管、烧腱灵、四果汤" },
        { label: "看点", value: "金銮湾日出、苏峰山环岛路、南门湾夜景" }
      ],
      body: [
        { type: "p", text: "去东山岛是一个临时决定。在厦门吃早饭时，朋友说：“坐动车到云霄，再转车一个小时就到。”我把行李寄存，买了一张最近的车票。下午三点，我已经站在铜陵镇的南门湾，风把头发吹得乱七八糟。" },
        { type: "p", text: "南门湾是《左耳》的取景地，海湾弯成一个月牙，房子贴着海建，颜色旧旧的。我沿着海边走，先看见晾在阳台上的鱼干，再看见一群放学的小孩追着一只狗。游客不多，日子还是本地人的日子。" },
        { type: "h2", text: "租一辆电动车，沿着苏峰山跑" },
        { type: "p", text: "在东山岛，最自由的交通方式是电动车。第二天上午，我花六十块钱租了一辆，沿着苏峰山环岛路往南开。路修在半山腰，左边是山，右边是海。转过一个弯，海突然放大，蓝得有点不真实。" },
        { type: "p", text: "我在观景台停了很久。海上有几只小船，慢得像不动。风很大，卖椰子的阿姨躲在伞下刷手机。她说，夏天这里人多得走不动，现在最好，“安静，海也干净。”" },
        { type: "quote", text: "海边的时间是圆的。你坐着不动，一天也会自己走完。" },
        { type: "h2", text: "金銮湾的日出与一碗面线糊" },
        { type: "p", text: "第三天五点半起床，骑去金銮湾看日出。沙滩很平，退潮后的水面像一面镜子，天边的云被染成橘红色。除了我和两个拍延时的人，只有几只白鹭。太阳升起来的时候，没有想象中那么壮观，但很温柔，像一个慢慢打开的手电筒。" },
        { type: "p", text: "回镇上吃早饭。一碗面线糊，加醋肉和卤蛋，再来一根油条。老板娘问我要不要加辣，我说好，她舀了一小勺，又笑着说：“我们这的辣不辣。”确实不辣，但很香。" },
        { type: "h2", text: "傍晚，渔船回来了" },
        { type: "p", text: "最后一晚，我去了铜陵港。夕阳把海面染成金色，渔船一艘接一艘回来，发动机的声音由远及近。岸上有人等着卸货，有人拎着桶买刚上岸的小管。我坐在防波堤上，看太阳一点点掉进海里，直到最后一艘船靠岸。" },
        { type: "p", text: "离开的时候，我在车上睡着了。醒来已经到云霄站，窗外的海不见了，取而代之的是成片的荔枝树。我摸了摸口袋里捡的贝壳，想起南门湾的风。东山岛没有教我什么大道理，它只是让我在一个傍晚，安安静静地等完了一艘船。" }
      ]
    }
  ];

  const HOME_TITLE = "Field Notes · 在路上 — 独立旅行手记";
  const FAV_KEY = "fieldnotes.favorites.v1";
  const bySlug = new Map(STORIES.map((story) => [story.slug, story]));

  /* --------------------------- Utilities --------------------------- */

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const pad2 = (n) => String(n).padStart(2, "0");
  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function esc(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function jumpTo(y) {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    window.scrollTo(0, y);
    root.style.scrollBehavior = previous;
  }

  function scrollToSection(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  }

  function normalizeQuery(value) {
    return value.trim().replace(/\s+/g, " ").toLowerCase();
  }

  /* ----------------------------- Icons ----------------------------- */

  const ICON_PIN = `<svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10Z" stroke="currentColor" stroke-width="1.3"/><circle cx="12" cy="11" r="2.1" stroke="currentColor" stroke-width="1.3"/></svg>`;
  const ICON_ARROW_UP_RIGHT = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const ICON_ARROW_LEFT = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const ICON_BOOKMARK = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path class="bookmark-path" d="M6.5 4.5h11a1 1 0 0 1 1 1v15l-6.5-4.4L5.5 20.5v-15a1 1 0 0 1 1-1Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;

  /* ---------------------------- Favorites ---------------------------- */

  let favorites = loadFavorites();

  function loadFavorites() {
    try {
      const raw = window.localStorage.getItem(FAV_KEY);
      const list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return new Set();
      return new Set(list.filter((slug) => bySlug.has(slug)));
    } catch (error) {
      return new Set();
    }
  }

  function persistFavorites() {
    try {
      window.localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(favorites)));
    } catch (error) {
      /* In-memory favorites still work when storage is unavailable. */
    }
  }

  function updateFavoriteUI() {
    const count = favorites.size;
    const countEl = $("#fav-count");
    if (countEl) {
      countEl.textContent = String(count);
      countEl.classList.toggle("has-items", count > 0);
    }
    const favLink = $(".main-nav .nav-favorites");
    if (favLink) {
      favLink.setAttribute("aria-label", count ? `我的收藏，${count} 篇` : "我的收藏");
    }

    $$("[data-save]").forEach((button) => {
      const story = bySlug.get(button.dataset.save);
      if (!story) return;
      const saved = favorites.has(story.slug);
      button.classList.toggle("is-saved", saved);
      button.setAttribute("aria-pressed", String(saved));
      const label = `${saved ? "取消收藏" : "收藏"}《${story.title}》`;
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
    });

    $$("[data-save-article]").forEach((button) => {
      const story = bySlug.get(button.dataset.saveArticle);
      if (!story) return;
      const saved = favorites.has(story.slug);
      const label = saved ? "已收进收藏" : "收藏本篇";
      button.classList.toggle("is-saved", saved);
      button.setAttribute("aria-pressed", String(saved));
      button.setAttribute("aria-label", saved ? "取消收藏本篇" : "收藏本篇");
      button.innerHTML = `${ICON_BOOKMARK}<span>${label}</span>`;
    });
  }

  let toastTimer = null;
  function showToast(message) {
    const toast = $("#toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("is-visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 2100);
  }

  function toggleFavorite(slug) {
    const story = bySlug.get(slug);
    if (!story) return;
    const willSave = !favorites.has(slug);
    if (willSave) favorites.add(slug);
    else favorites.delete(slug);
    persistFavorites();
    updateFavoriteUI();
    showToast(willSave ? "已收进我的收藏" : "已从收藏里移除");
    if (state.route.name === "favorites") renderFavoritesPage();
  }

  /* ---------------------------- Rendering ---------------------------- */

  function coverFallbackHTML(story) {
    return `<span class="cover-fallback" aria-hidden="true">${esc(story.placeChar)}</span>`;
  }

  function bindCoverFallbacks(root = document) {
    $$(".cover img", root).forEach((img) => {
      const fail = () => {
        const cover = img.closest(".cover");
        if (cover) cover.classList.add("cover--missing");
        img.remove();
      };
      if (img.complete && img.naturalWidth === 0) {
        fail();
      } else {
        img.addEventListener("error", fail, { once: true });
      }
    });
  }

  function storyCardHTML(story) {
    const saved = favorites.has(story.slug);
    return `
      <article class="story-card reveal" data-slug="${story.slug}">
        <a class="card-link" href="#/story/${story.slug}" aria-label="阅读《${esc(story.title)}》">
          <div class="card-media cover">
            ${coverFallbackHTML(story)}
            <img src="${story.image}" alt="${esc(story.imageAlt)}" width="${story.imgW}" height="${story.imgH}" loading="lazy" decoding="async">
          </div>
          <div class="card-body">
            <div class="card-kicker">
              <span class="card-num">${story.num}</span>
              <span class="card-cat">${story.category}</span>
              <span class="card-place">${story.place}</span>
            </div>
            <h3 class="card-title">${esc(story.title)}</h3>
            <p class="card-excerpt">${esc(story.excerpt)}</p>
            <div class="card-meta">
              <span>${story.date}</span><span class="meta-sep">·</span><span>${story.readTime}阅读</span>
            </div>
          </div>
        </a>
        <button class="save-btn${saved ? " is-saved" : ""}" type="button" data-save="${story.slug}" aria-pressed="${saved}" aria-label="${saved ? "取消收藏" : "收藏"}《${esc(story.title)}》" title="${saved ? "取消收藏" : "收藏"}《${esc(story.title)}》">
          ${ICON_BOOKMARK}
        </button>
      </article>`;
  }

  function applyGridLayout(cards) {
    const count = cards.length;
    if (!count) return;
    const pattern = [
      ["span-7", "ratio-wide"],
      ["span-5", "ratio-tall", "offset-down"],
      ["span-5", "ratio-tall"],
      ["span-7", "ratio-wide", "offset-down"],
      ["span-6", "ratio-square"],
      ["span-6", "ratio-square"]
    ];
    cards.forEach((card, index) => {
      card.classList.remove("span-5", "span-6", "span-7", "span-8", "offset-down", "ratio-wide", "ratio-tall", "ratio-square");
      if (count === 1) {
        card.classList.add("span-8", "ratio-wide");
        return;
      }
      if (index === count - 1 && count % 2 === 1 && count > 2) {
        card.classList.add("span-7", "ratio-wide");
        return;
      }
      card.classList.add(...pattern[index % pattern.length]);
    });
  }

  function observeReveals(root) {
    const cards = $$(".story-card.reveal", root);
    if (!cards.length) return;
    if (reducedMotion() || !("IntersectionObserver" in window)) {
      cards.forEach((card) => card.classList.add("is-visible"));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { rootMargin: "0px 0px -36px 0px", threshold: 0.04 }
    );
    cards.forEach((card, index) => {
      card.style.setProperty("--reveal-delay", `${Math.min(index, 4) * 65}ms`);
      observer.observe(card);
    });
    /* Safety net: never leave editorial content hidden if observation is delayed. */
    window.setTimeout(() => {
      cards.forEach((card) => card.classList.add("is-visible"));
      observer.disconnect();
    }, 1500);
  }

  function renderFeatured() {
    const story = STORIES[0];
    const host = $("#featured");
    if (!host) return;
    host.innerHTML = `
      <article class="feature-card">
        <a class="feature-link" href="#/story/${story.slug}" aria-label="阅读本期精选《${esc(story.title)}》">
          <div class="feature-media cover">
            ${coverFallbackHTML(story)}
            <img src="${story.image}" alt="${esc(story.imageAlt)}" width="${story.imgW}" height="${story.imgH}" fetchpriority="high" decoding="async">
            <span class="tag-pill">本期精选 · Editor's Pick</span>
            <span class="coords">${story.coords}</span>
            <div class="feature-copy">
              <div class="feature-text">
                <span class="feature-place">${ICON_PIN}${story.place}</span>
                <h2 class="feature-title">${esc(story.featuredTitle[0])}<br>${esc(story.featuredTitle[1])}</h2>
                <p class="feature-excerpt">${esc(story.deck)}</p>
                <div class="feature-meta">${story.date} · ${story.readTime}阅读</div>
              </div>
              <span class="feature-cta">翻开这篇手记 <span class="cta-circle">${ICON_ARROW_UP_RIGHT}</span></span>
            </div>
          </div>
        </a>
      </article>`;
    const foot = $("#featured-count");
    if (foot) {
      const footPlace = story.place.split(" · ").reverse().join(" · ");
      foot.textContent = `${story.num} / ${pad2(STORIES.length)} —— ${footPlace}`;
    }
    bindCoverFallbacks(host);
  }

  const state = {
    route: { name: "home", slug: null },
    category: "all",
    query: "",
    homeScroll: null,
    intent: null,
    navStack: []
  };

  let searchTimer = null;

  function filteredStories() {
    const query = normalizeQuery(state.query);
    return STORIES.filter((story) => {
      const categoryOK = state.category === "all" || story.category === state.category;
      if (!categoryOK) return false;
      if (!query) return true;
      const haystack = [story.title, story.excerpt, story.deck, story.place, story.category, story.keywords].join(" ").toLowerCase();
      return haystack.includes(query);
    });
  }

  function updateFilterUI() {
    $$(".filter-btn").forEach((button) => {
      const active = button.dataset.category === state.category;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function renderResultLine(count) {
    const line = $("#result-line");
    if (!line) return;
    const query = state.query.trim();
    let text = "";
    if (count === 0) {
      text = "没有找到手记 · 换个关键词试试";
    } else if (state.category === "all" && !query) {
      text = `共 ${pad2(count)} 篇手记 · 按时间倒序`;
    } else {
      const parts = [`找到 ${pad2(count)} 篇手记`];
      if (state.category !== "all") parts.push(state.category);
      if (query) parts.push(`关键词「${query}」`);
      text = parts.join(" · ");
    }
    line.textContent = text;
  }

  function renderStoryGrid() {
    const grid = $("#story-grid");
    const empty = $("#empty-state");
    if (!grid) return;
    const list = filteredStories();
    grid.innerHTML = list.map(storyCardHTML).join("");
    const cards = $$(".story-card", grid);
    applyGridLayout(cards);
    bindCoverFallbacks(grid);
    observeReveals(grid);
    if (empty) empty.hidden = list.length !== 0;
    grid.hidden = list.length === 0;
    renderResultLine(list.length);
    updateFavoriteUI();
  }

  function renderFavoritesPage() {
    const listEl = $("#favorites-list");
    const empty = $("#favorites-empty");
    if (!listEl) return;
    const list = STORIES.filter((story) => favorites.has(story.slug));
    listEl.innerHTML = list.map(storyCardHTML).join("");
    bindCoverFallbacks(listEl);
    observeReveals(listEl);
    listEl.hidden = list.length === 0;
    if (empty) empty.hidden = list.length !== 0;
  }

  function renderBody(story) {
    return story.body
      .map((block) => {
        if (block.type === "p") return `<p>${esc(block.text)}</p>`;
        if (block.type === "h2") return `<h2>${esc(block.text)}</h2>`;
        if (block.type === "quote") return `<blockquote>${esc(block.text)}</blockquote>`;
        if (block.type === "figure") {
          return `
            <figure>
              <div class="cover">
                ${coverFallbackHTML(story)}
                <img src="${block.src}" alt="${esc(block.alt)}" width="${block.width}" height="${block.height}" loading="lazy" decoding="async">
              </div>
              <figcaption>${esc(block.caption)}</figcaption>
            </figure>`;
        }
        return "";
      })
      .join("");
  }

  function relatedStories(story) {
    const index = STORIES.findIndex((item) => item.slug === story.slug);
    return [1, 2].map((offset) => STORIES[(index + offset) % STORIES.length]);
  }

  function renderArticle(story) {
    const view = $("#article-view");
    if (!view) return;
    const saved = favorites.has(story.slug);
    const related = relatedStories(story);
    const tags = story.tags.join("　");
    view.innerHTML = `
      <div class="container">
        <div class="article-toolbar">
          <a class="back-link" href="#/" data-back>${ICON_ARROW_LEFT}<span>返回手记</span></a>
          <button class="save-label-btn${saved ? " is-saved" : ""}" type="button" data-save-article="${story.slug}" aria-pressed="${saved}" aria-label="${saved ? "取消收藏本篇" : "收藏本篇"}">${ICON_BOOKMARK}<span>${saved ? "已收进收藏" : "收藏本篇"}</span></button>
        </div>

        <header class="article-head">
          <p class="article-kicker"><span class="kicker-rule" aria-hidden="true"></span>${story.category}手记<span class="dot" aria-hidden="true"></span>${story.place}</p>
          <h1 class="article-title" id="article-title">${story.featuredTitle.map((line) => `<span class="title-seg">${esc(line)}</span>`).join("")}</h1>
          <p class="article-deck">${esc(story.deck)}</p>
          <div class="article-meta">
            <span>林野</span>
            <span>${story.date}</span>
            <span>${story.readTime}阅读</span>
            <span>${story.place}</span>
          </div>
        </header>

        <figure class="article-hero">
          <div class="cover">
            ${coverFallbackHTML(story)}
            <img src="${story.image}" alt="${esc(story.imageAlt)}" width="${story.imgW}" height="${story.imgH}" fetchpriority="high" decoding="async">
          </div>
          <figcaption>${esc(story.heroCaption)}</figcaption>
        </figure>

        <div class="article-layout">
          <aside class="article-rail" aria-label="路线便签">
            <div class="rail-card">
              <p class="rail-title">Field Notes / 路线便签</p>
              <dl class="rail-facts">
                ${story.notes.map((note) => `<div><dt>${esc(note.label)}</dt><dd>${esc(note.value)}</dd></div>`).join("")}
              </dl>
              <p class="rail-tags">${esc(tags)}</p>
            </div>
          </aside>
          <div class="article-body">
            ${renderBody(story)}
          </div>
        </div>

        <div class="article-end">
          <p class="article-signature">— 林野，写于杭州</p>
          <button class="save-label-btn${saved ? " is-saved" : ""}" type="button" data-save-article="${story.slug}" aria-pressed="${saved}" aria-label="${saved ? "取消收藏本篇" : "收藏本篇"}">${ICON_BOOKMARK}<span>${saved ? "已收进收藏" : "收藏本篇"}</span></button>
        </div>

        <section class="related" aria-labelledby="related-title">
          <div class="related-head">
            <h2 id="related-title">继续走，去下一站</h2>
            <a href="#/" data-nav-home data-scroll-target="stories">全部手记 →</a>
          </div>
          <div class="related-grid">
            ${related
              .map(
                (item) => `
              <article class="mini-card">
                <a href="#/story/${item.slug}" aria-label="阅读《${esc(item.title)}》">
                  <div class="cover">
                    ${coverFallbackHTML(item)}
                    <img src="${item.image}" alt="${esc(item.imageAlt)}" width="${item.imgW}" height="${item.imgH}" loading="lazy" decoding="async">
                  </div>
                  <p class="mini-meta">${item.place} · ${item.readTime}阅读</p>
                  <h3 class="mini-title">${esc(item.title)}</h3>
                </a>
              </article>`
              )
              .join("")}
          </div>
        </section>
      </div>`;
    bindCoverFallbacks(view);
  }

  /* ----------------------------- Routing ----------------------------- */

  function parseRoute() {
    const hash = window.location.hash || "#/";
    if (hash.startsWith("#/story/")) {
      const slug = hash.slice("#/story/".length).split("?")[0];
      if (bySlug.has(slug)) return { name: "story", slug };
      return { name: "home", slug: null, invalid: true };
    }
    if (hash.startsWith("#/favorites")) return { name: "favorites", slug: null };
    return { name: "home", slug: null };
  }

  function setNavState(route) {
    $$("[data-nav-home]").forEach((link) => {
      link.classList.toggle("is-active", route.name === "home" && link.dataset.scrollTarget === "stories");
    });
    const favLink = $(".main-nav [data-route-favorites]");
    if (favLink) {
      favLink.classList.toggle("is-active", route.name === "favorites");
      if (route.name === "favorites") favLink.setAttribute("aria-current", "page");
      else favLink.removeAttribute("aria-current");
    }
  }

  function setDocumentTitle(route) {
    if (route.name === "story") {
      const story = bySlug.get(route.slug);
      document.title = story ? `${story.title} — Field Notes · 在路上` : HOME_TITLE;
    } else if (route.name === "favorites") {
      document.title = "我的收藏 — Field Notes · 在路上";
    } else {
      document.title = HOME_TITLE;
    }
  }

  function showView(name) {
    ["home", "article", "favorites"].forEach((viewName) => {
      const el = document.getElementById(`${viewName}-view`);
      if (el) el.hidden = viewName !== name;
    });
  }

  function focusHeading(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.setAttribute("tabindex", "-1");
    el.focus({ preventScroll: true });
  }

  function updateReadingProgress() {
    const bar = $("#reading-progress");
    if (!bar) return;
    if (state.route.name !== "story") {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    const span = bar.firstElementChild;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    const progress = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    if (span) span.style.width = `${(progress * 100).toFixed(2)}%`;
  }

  function renderRoute() {
    const previous = state.route;
    let route = parseRoute();

    if (route.invalid) {
      window.history.replaceState(null, "", "#/");
      route = { name: "home", slug: null };
    }

    if (previous.name === "home" && route.name !== "home") {
      state.homeScroll = window.scrollY;
    }

    state.route = route;
    setDocumentTitle(route);
    setNavState(route);

    const lastInStack = state.navStack[state.navStack.length - 1];
    if (!lastInStack || lastInStack.name !== route.name || lastInStack.slug !== route.slug) {
      state.navStack.push(route);
    }

    if (route.name === "story") {
      const story = bySlug.get(route.slug);
      if (!story) {
        renderRoute();
        return;
      }
      renderArticle(story);
      showView("article");
      updateFavoriteUI();
      jumpTo(0);
      updateReadingProgress();
      window.requestAnimationFrame(() => focusHeading("article-title"));
      return;
    }

    if (route.name === "favorites") {
      renderFavoritesPage();
      showView("favorites");
      updateFavoriteUI();
      jumpTo(0);
      updateReadingProgress();
      window.requestAnimationFrame(() => focusHeading("favorites-title"));
      return;
    }

    showView("home");
    updateReadingProgress();
    const intent = state.intent;
    state.intent = null;

    if (previous.name === "home" && !intent && !(window.location.hash === "#stories" || window.location.hash === "#about")) {
      return;
    }

    window.requestAnimationFrame(() => {
      let focusId = "home-title";
      if (intent && intent.type === "scroll") {
        focusId = intent.target === "about" ? "about-title" : "stories-title";
        scrollToSection(intent.target);
      } else if (intent && intent.type === "home-top") {
        jumpTo(0);
      } else if (previous.name !== "home" && state.homeScroll !== null) {
        jumpTo(state.homeScroll);
        if (state.homeScroll > 220) focusId = "stories-title";
      } else if (window.location.hash === "#stories" || window.location.hash === "#about") {
        scrollToSection(window.location.hash.slice(1));
        focusId = window.location.hash === "#about" ? "about-title" : "stories-title";
      } else {
        jumpTo(0);
      }
      if (previous.name !== "home") focusHeading(focusId);
    });
  }

  /* ----------------------------- Events ----------------------------- */

  function setupFilters() {
    const filters = $(".filters");
    if (!filters) return;
    const buttons = $$(".filter-btn", filters);
    buttons.forEach((button) => {
      button.addEventListener("click", () => {
        if (state.category === button.dataset.category) return;
        state.category = button.dataset.category;
        updateFilterUI();
        renderStoryGrid();
      });
    });
  }

  function setupSearch() {
    const input = $("#search-input");
    const clear = $("#search-clear");
    const emptyReset = $("#empty-reset");
    if (!input) return;

    input.addEventListener("input", () => {
      state.query = input.value;
      if (clear) clear.hidden = input.value.length === 0;
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(renderStoryGrid, 130);
    });

    if (clear) {
      clear.addEventListener("click", () => {
        input.value = "";
        state.query = "";
        clear.hidden = true;
        input.focus();
        renderStoryGrid();
      });
    }

    if (emptyReset) {
      emptyReset.addEventListener("click", () => {
        state.category = "all";
        state.query = "";
        input.value = "";
        if (clear) clear.hidden = true;
        updateFilterUI();
        renderStoryGrid();
        const firstCard = $(".story-card .card-link");
        if (firstCard) firstCard.focus({ preventScroll: true });
      });
    }
  }

  function setupStaticCounts() {
    $$(".filter-btn").forEach((button) => {
      const count = button.dataset.category === "all" ? STORIES.length : STORIES.filter((story) => story.category === button.dataset.category).length;
      const badge = $(".filter-count", button);
      if (badge) badge.textContent = pad2(count);
    });
  }

  function setupDelegatedEvents() {
    document.addEventListener("click", (event) => {
      const saveButton = event.target.closest("[data-save], [data-save-article]");
      if (saveButton) {
        event.preventDefault();
        const slug = saveButton.dataset.save || saveButton.dataset.saveArticle;
        if (slug) toggleFavorite(slug);
        return;
      }

      const back = event.target.closest("[data-back]");
      if (back) {
        event.preventDefault();
        if (state.navStack.length > 1) {
          window.history.back();
        } else {
          state.intent = { type: "restore" };
          window.location.hash = "#/";
        }
        return;
      }

      const scrollLink = event.target.closest("[data-scroll-target]");
      if (scrollLink) {
        event.preventDefault();
        const target = scrollLink.dataset.scrollTarget;
        if (state.route.name === "home") {
          scrollToSection(target);
        } else {
          state.intent = { type: "scroll", target };
          window.location.hash = "#/";
        }
        return;
      }

      const homeLink = event.target.closest("[data-route-home]");
      if (homeLink) {
        if (state.route.name === "home") {
          event.preventDefault();
          jumpTo(0);
        } else {
          state.intent = { type: "home-top" };
        }
        return;
      }

      const goStories = event.target.closest("[data-go-stories]");
      if (goStories) {
        event.preventDefault();
        if (state.route.name === "home") {
          scrollToSection("stories");
        } else {
          state.intent = { type: "scroll", target: "stories" };
          window.location.hash = "#/";
        }
      }
    });

    window.addEventListener("hashchange", renderRoute);

    let rafPending = false;
    window.addEventListener(
      "scroll",
      () => {
        if (rafPending) return;
        rafPending = true;
        window.requestAnimationFrame(() => {
          updateReadingProgress();
          rafPending = false;
        });
      },
      { passive: true }
    );

    window.addEventListener("resize", updateReadingProgress);

    window.addEventListener("storage", (event) => {
      if (event.key !== FAV_KEY) return;
      favorites = loadFavorites();
      updateFavoriteUI();
      if (state.route.name === "favorites") renderFavoritesPage();
    });

    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && state.route.name === "story") {
        const back = $("[data-back]");
        if (back) back.click();
      }
    });
  }

  /* ------------------------------ Init ------------------------------ */

  function init() {
    renderFeatured();
    setupStaticCounts();
    updateFilterUI();
    renderStoryGrid();
    renderFavoritesPage();
    updateFavoriteUI();
    setupFilters();
    setupSearch();
    setupDelegatedEvents();

    state.navStack = [parseRoute()];
    renderRoute();

    const initialHash = window.location.hash;
    if (initialHash === "#stories" || initialHash === "#about") {
      window.setTimeout(() => scrollToSection(initialHash.slice(1)), 60);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
