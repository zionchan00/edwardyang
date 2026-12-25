#!/usr/bin/env python3
"""
Empirical Gold-Set Character Error Rate (CER) Evaluator across 5 human-verified Pilot pages
spanning Book 5 (1990s phototypeset CJK), Book 4 (2012 oral history Q&A), Book 3 (HKIFF multi-column
+ sidebar), Book 1B (dense 1979 US diary Chinese translation), and Book 1A (2001 English screenplay
facsimile + Edward Yang's cursive pencil marginalia).
"""
import difflib
import json
import re
import unicodedata
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
RUN_DIR = REPO_ROOT / "work" / "ocr_runs" / "pilot"
DATA_DIR = REPO_ROOT / "archive_data"

# Orthodox Taiwanese typesetting glyph equivalents (treated as equivalent when scoring CER,
# while preserving exact printed codepoints in the canonical edition):
VARIANT_MAP = str.maketrans({
    "眞": "真",
    "爲": "為",
    "裏": "裡",
    "着": "著",
    "衆": "眾",
    "羣": "群",
    "峯": "峰",
    "〇": "0",
})

GOLD_TRUTH = {
    "IMG_2650_R": {
        "stratum": "printed_cjk",
        "text": (
            "實際點來說，我們連蒐集文化歷史的基本動作都沒有，研究電影的人都知道，要找一張劇照，一個演職員表，"
            "一個劇情簡介，有時都是上山下海的艱巨工程。原因無它，電影界跟著大社會環境走，不尊敬歷史，無暇顧反省。"
            "所以，電影界的動作很多，一會兒是談HDTV，一會兒是忙著建三百六十度的環形銀幕。依我看來，這些動作都是敷衍"
            "「不落伍」的現實，真正的電影紮根差得遠。"
            "所以金馬獎的工作人員們，在考慮該出什麼樣的配合刊物時，我建議她們就是該出這個平平實實的電影檔案，"
            "為電影圈長期累積一切最基本的文字、圖片歷史。一年也許看不出大成績，十年後你看看，它便是一套小辭庫。"
            "我們的國家丟掉了這麼多東西，在我們手上能留一分便是一分。不敢說是殷鑒怵惕，但是下一代的人起碼不能像我們，"
            "如此地進退失據。焦雄屏"
        ),
    },
    "IMG_2592_R": {
        "stratum": "printed_cjk",
        "text": (
            "楊導的作品向以多線敘事、多重角色著稱，說起來，《一頁台北》也有著類似的敘事結構，這是受到楊導的影響嗎？"
            "陳我的最新作品《明天記得愛上我》同樣也有很多角色，一直以來，我都喜歡同時講述很多人的故事，而且，那些人的故事"
            "最終皆指涉向同一個故事。我就是喜歡多線敘事的結構，說不上來為什麼，不管是我喜歡的小說或電影，皆採取了類似的敘"
            "事手法。在我尚未拍片前就接觸了楊導，他的劇本同樣是多線敘事，多多少少一定有受到他的影響。"
            "在劇本寫作上，他有無提供什麼樣的建議？"
            "陳楊導常說，寫劇本時，情節的演進一定不能理所當然，但又要讓觀眾覺得只能那樣子處理，所以當我在寫劇本的時候，常"
            "會思索，如何讓事情猜不出來，但又必須有其邏輯。楊導還會提醒，人的個性其實不是通過台詞去表現，而是藉由與人的互"
            "動，或是置身在環境裡所產生的反應。"
            "楊導本身很喜歡德國新浪潮的電影，而《一頁台北》恰好是由溫德斯擔任監製，你們有聊過溫德斯的電影嗎？"
            "陳我沒有跟他聊過，而且我認識溫德斯的時候，也差不多是楊導走的時候，所以沒有機會跟他們倆同時接觸，我猜他們一定"
            "曾經在國際影展上接觸過。很可惜沒有機會問他對於溫德斯作品的看法。我知道楊導很喜歡荷索，但他對於溫德斯的看法就"
            "不得而知了。"
            "原定拍完《一頁台北》之後，緊接著要開拍的是《南京東路》，過去接受媒體採訪時，你這麼講述這部片：「下一"
            "部片是一個發生在1980年代台灣經濟起飛時期的故事，場景設定在南京東路。我希望做出一種像美國片《公寓春光》(The"
            "Apartment,1960)的感覺，它也是一個喜劇，但背景是劇烈的經濟變化，那個年代有很多美商來台，我覺得那個世界很有趣。"
            "亞洲國家的發展，大多都是在大發展時開始大量接觸外國文化，所以那幾年的貿易公司剛好被兩個世界卡住，也會發生很多荒"
            "謬的事情，劇情會比《一頁台北》再更重一點。」[1]故事大綱作"
        ),
    },
    "IMG_1967_S": {
        "stratum": "printed_cjk",
        "text": (
            "另一種獨裁暴政，其比開發中國家原存有的形式還要嚴重一百倍。最糟的是，生活在如此體制下的人，會變得越發孤立，"
            "無法再像從前一樣，信任自己身處的社會與身邊的同胞，因為人人都是你在追求社會地位的過程中最大的競爭對手。"
            "結果就是，道德標準不復存在，烏托邦也離我們更遠。所有美國在一九七〇年代經歷的危機，沒有一個不是自食其果："
            "越戰、伊朗、柬埔寨、石油危機，還有自己的石油公司等罪行。然而，從什麼時候開始，一個國家可以在對其他國家犯了這麼多的錯之後，"
            "還能繼續保持世界領袖的地位？現在是時候重新檢視民主和人權的真正意義了！民主、基督教與資本主義的結合生出了一個可怕、"
            "嚇人的怪物，這在人類歷史上從未有過。我相信，從一個國家的藝術與文化發展可以清晰看出其存在的價值。"
            "每個社會都有責任為人類的歷史文化做出貢獻，如果這一點不被認可，整個社會的組成分子就會岌岌可危。"
            "什麼是民主的基本骨幹？就是由大多數人決定社會的運作方式，對吧？我們都知道，要做出正確的決定需要知識和遠見，"
            "所以大多數人必須受過良好的教育及知識的啟蒙，才能完善民主的進程。當教育失敗，民主也會失敗。更糟的是，"
            "一個沒有文化根基的國家，不僅會在教育上遭遇極大的困難，還要承受日常生活中不斷轟炸人民的商業化洗腦與掣肘。"
            "為什麼美國人喜歡開大車？為什麼他們永遠拍不出好的電影？又為什麼住在人口分散的郊區，房子大到自己根本無法照料？"
            "為何在美國，一個人的社會地位要透過他所擁有的物質財富來決定？選舉的時候，大概不到百分之五十的選民——還不是總人口——出來投票，"
            "而且獲勝者只需稍微超過總投票數的一半即可當選。也就是說只占總人口的四分之一，天哪！這就是所謂的「大多數人」嗎？"
            "也許他們是「在乎」的大多數人，但這難道不算違背民主的初衷嗎？大家可能會好奇，這些人每天早上醒來，看著鏡子時，"
            "是如何面對自己的良心。其實很簡單：上教堂去！他們在每個星期天懺悔，而在其他日子裡犯罪。有些人連這點都難以做到，"
            "於是遁入某個縱容他們逃逸的旁門教派。"
        ),
    },
    "IMG_2188_S": {
        "stratum": "printed_cjk_multicolumn",
        "text": (
            "杜可風與楊德昌"
            "您是怎麼發現杜可風的？"
            "1980年我正在寫《一九零五年的冬天》的劇本。我們在1980年末、1981年初完成前置，1981年2月在日本開拍。"
            "1980年末準備劇本時，導演余為政已經在找合作的人，徐克就有參與演出。我們那時年輕，有許多胡思亂想和很奇怪的想法。"
            "其中一個攝影師導演想找杜可風，當時他在拍電視，導演看了覺得他很強。我們就約他喝咖啡談這個計畫，那是我們第一次認識。"
            "本來《一九零五年的冬天》會是杜可風的第一部電影作品，但當時他在中視，沒辦法走開，臨時換了別人。我一直對他的作品很欣賞，希望跟他合作。"
            "拍《光陰的故事》的時候，我跟中影很多老派的攝影師、技術人員，有很多很難溝通的地方，我就想「啊！下次拍電影一定要找Chris」。"
            "到了《海灘的一天》，還沒開拍前我就很堅持一定要用杜可風。《海灘的一天》是中影公司和新藝城聯合製作的，新藝城是香港一個很成功的電影製片廠，"
            "當時由張艾嘉負責。她也是《海灘的一天》的主角，她很支持我的看法，跟中影的保守勢力做了很多溝通。最後杜可風終於參與這部電影，"
            "不過還是要跟另外一位中影的攝影師合作。中影的攝影師是張惠恭，他也是個很有經驗的人，這部片子的視覺、技術水平因這些元素的組合而變得有趣。"
            "我覺得這部片另一個重要之處，是杜可風在這部戲讓大家看到他的天分。除了他以外，還有錄音工程師杜篤之"
            "杜篤之從此參與了您接下來的每一部作品？"
            "他從《一九零五年的冬天》就開始跟我合作，那也是他的第一部電影。之前他都是做助理，這是他第一次正式出任錄音工程師。"
            "另外一個「第一次」是剪接師陳博文，接下來他參與了很多好片。所以《一九零五年的冬天》背後有很多老故事。而且還差一點點就是Chris的第一部片笑"
            "吳念真初次見到楊德昌，說他自大也好，自信也好，當時他常來中影，打扮很時髦，曾穿着一件T恤上面寫着HerzogBressonYang荷索布烈遜楊德昌。"
            "後來證明他的確有實力，所以有他特殊的自信。"
            "《海灘的一天》工作兩個月後，公司一直催劇本，我才慢慢清楚到他在做的工作，是類似做一本「富有理性分析的小說」。"
            "後來我寫完劇本厚厚一大本，拿給他之後，第二天看完丟給我，上面都畫叉，然後還跑過來公司跟我討論，「要不要找張毅重新寫一遍？」"
            "在這樣的過程中，常常被他欺負，但是你不得不佩服他。要形容楊德昌這個人，其實楊德昌的表情就像他的電影，笑起來的時候瞇瞇眼，"
            "像個小孩天真無邪；開始翻臉的時候，很可怕，表情整個揪在一起。"
        ),
    },
    "IMG_1904_S": {
        "stratum": "facsimile_with_cursive_notes",
        "text": (
            "1 format 8x11 2 Reference of Pearl Harbor THE ASSASSINATION by Edward YANG Reformist Pacifist All rights reserved 2001 "
            "CAPTION Hong Kong 1941 One Month Before Christmas "
            "EXT MOVIE THEATRE EVENING "
            "The newest downtown theatre built in the then trendy art Deco style complete with shimmering marquee Elegantly dressed "
            "pedestrians and exotic cars line the surrounding streets "
            "A large crowd gathers outside and amongst them stands CANDACE YANG a beautiful young Chinese woman dressed in her college "
            "student uniform but made up otherwise in a very western fashion She waits anxiously by the ticket office "
            "The movie crowd gradually gets smaller and smaller slowly pouring into the theatre but the girl does not go in "
            "EXT BACK STREET KOWLOON EVENING "
            "A run down area of town in total contrast to the previous locale Two young men stand around smoking nervously eyeing the "
            "entrance of a nearby building They are LO JUNSHENG a college aged young man and his FRIEND "
            "Speaking in very local Cantonese "
            "FRIEND How long has he been in there "
            "LO He s taking his time I suppose "
            "Lo starts to light another cigarette when someone emerges from the building "
            "Lo suddenly alerts himself but relaxes when he realizes that the person was not his target Some women enter and from the "
            "way they are dressed one can assume the building is a low rate brothel Lo decides to move away from where he is standing "
            "making sure that he will not be spotted "
            "LO S FRIEND So who is this guy again "
            "LO I don t know They didn t tell me exactly 1 "
            "暗殺英文劇本 Assassination English screenplay 2001"
        ),
    },
}


def substantive_only(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).translate(VARIANT_MAP)
    s = re.sub(r"</?del>", "", s)
    s = re.sub(r"\[ins:\s*([^\]]*)\]", r"\1", s)
    return "".join(ch for ch in s if unicodedata.category(ch).startswith(("L", "N")))


def levenshtein_distance(a: str, b: str) -> tuple[int, list[str]]:
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    edits = 0
    diffs = []
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            continue
        cost = max(i2 - i1, j2 - j1)
        edits += cost
        ctx_l = a[max(0, i1 - 6) : i1]
        ctx_r = a[i2 : i2 + 6]
        diffs.append(f"{tag}: gold='{ctx_l}[{a[i1:i2]}]{ctx_r}' vs pred='[{b[j1:j2]}]'")
    return edits, diffs


def main():
    rows = []
    printed_totals = {"gold_chars": 0, "g_err": 0, "c_err": 0, "adj_err": 0}

    for pid, meta in GOLD_TRUTH.items():
        rec = json.loads((RUN_DIR / f"{pid}.json").read_text())
        gold = substantive_only(meta["text"])

        g_txt = substantive_only("".join(b.get("text", "") for b in rec["raw_keys"]["gemini_4_neon"].get("blocks", [])))
        c_txt = substantive_only("".join(b.get("text", "") for b in rec["raw_keys"]["claude_sonnet_5_5"].get("blocks", [])))
        adj_txt = substantive_only("".join(b.get("text", "") for b in rec.get("canonical_blocks", [])))

        g_err, g_diffs = levenshtein_distance(gold, g_txt)
        c_err, c_diffs = levenshtein_distance(gold, c_txt)
        a_err, a_diffs = levenshtein_distance(gold, adj_txt)

        n = len(gold)
        if meta["stratum"].startswith("printed"):
            printed_totals["gold_chars"] += n
            printed_totals["g_err"] += g_err
            printed_totals["c_err"] += c_err
            printed_totals["adj_err"] += a_err

        row = {
            "page_id": pid,
            "stratum": meta["stratum"],
            "gold_substantive_chars": n,
            "gemini_4_neon": {"errors": g_err, "cer_pct": round(100 * g_err / n, 3), "diffs": g_diffs},
            "claude_sonnet_5_5": {"errors": c_err, "cer_pct": round(100 * c_err / n, 3), "diffs": c_diffs},
            "reconciled_canonical": {"errors": a_err, "cer_pct": round(100 * a_err / n, 3), "diffs": a_diffs},
        }
        rows.append(row)
        print(
            f"{pid} ({meta['stratum']}): {n} chars | Gemini CER={row['gemini_4_neon']['cer_pct']}% ({g_err}) | "
            f"Claude CER={row['claude_sonnet_5_5']['cer_pct']}% ({c_err}) | "
            f"Reconciled CER={row['reconciled_canonical']['cer_pct']}% ({a_err})"
        )
        for label, dl in [("G", g_diffs), ("C", c_diffs), ("Adj", a_diffs)]:
            if dl:
                print(f"   {label} diffs:", dl[:6])

    n_p = printed_totals["gold_chars"]
    summary = {
        "printed_gold_pages": 4,
        "printed_gold_substantive_chars": n_p,
        "printed_gemini_4_neon_cer_pct": round(100 * printed_totals["g_err"] / n_p, 4),
        "printed_claude_sonnet_5_5_cer_pct": round(100 * printed_totals["c_err"] / n_p, 4),
        "printed_reconciled_double_key_cer_pct": round(100 * printed_totals["adj_err"] / n_p, 4),
        "pages": rows,
    }
    (DATA_DIR / "gold_cer_report.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2))
    print("\n=== SUMMARY (PRINTED CJK MULTI-BOOK GOLD SET) ===")
    print(json.dumps({k: v for k, v in summary.items() if k != "pages"}, indent=2))


if __name__ == "__main__":
    main()
