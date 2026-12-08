//! Select a direction before requesting a work and compare the actual result before offering it.
use super::{PaletteBrief, BALL_BRIEFS, PALETTE_BRIEFS, SHELL_BRIEFS};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashSet, VecDeque},
    hash::{BuildHasher, Hash, Hasher},
    sync::{LazyLock, Mutex},
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    Palette,
    Ball,
    Preset,
    Shell,
    Note,
    Template,
}

const WRITING: &[PaletteBrief] = &[
    PaletteBrief {
        id: "action",
        concept: "围绕下一步行动组织，重要的待办先写，必要时再补说明",
    },
    PaletteBrief {
        id: "sequence",
        concept: "按先后顺序把已知信息分成几个阶段，适合交接和复查",
    },
    PaletteBrief {
        id: "questions",
        concept: "用少量具体问题串起正文，把已知答案和待填处放在对应问题下",
    },
    PaletteBrief {
        id: "record",
        concept: "以简短结论开头，从事实、依据和待确认事项三个角度记录",
    },
    PaletteBrief {
        id: "compare",
        concept: "如有可比的项目，用简短对照或表格并排整理，避免长段说明",
    },
    PaletteBrief {
        id: "check",
        concept: "抓住容易遗漏的检查项，把完成条件写成简短清单",
    },
];

const NOTES: &[PaletteBrief] = &[
    PaletteBrief {
        id: "note-when",
        concept: "两行短记：首行用已有时间或事项领起，次行放另一条已知细节；不使用字段标签",
    },
    PaletteBrief {
        id: "note-subject",
        concept: "小标题式：正文中把已有事项写成 Markdown 的 ## 小标题，换行后写剩余已知细节",
    },
    PaletteBrief {
        id: "note-person",
        concept: "字段式：正文以简短字段名加全角冒号逐行排列，如“事项：”“准备：”，仅列原文有值的字段",
    },
    PaletteBrief {
        id: "note-list",
        concept: "勾选式：正文以 Markdown 待办框 - [ ] 开头，把原文要做的事写入框后；已有准备事项可另起一行",
    },
    PaletteBrief {
        id: "note-bullets",
        concept: "要点式：正文以 Markdown 无序列表 - 分条列出原文中的关键事项与细节，简明易扫读",
    },
];

impl Kind {
    fn briefs(self) -> &'static [PaletteBrief] {
        match self {
            Self::Palette => PALETTE_BRIEFS,
            Self::Ball | Self::Preset => BALL_BRIEFS,
            Self::Shell => SHELL_BRIEFS,
            Self::Note => NOTES,
            Self::Template => WRITING,
        }
    }
    fn difference(self) -> &'static str {
        match self {
            Self::Palette => "对比主界面、主按钮和强调色的冷暖与明暗关系",
            Self::Ball | Self::Preset => "改变静态球面的轮廓、材质、外围装饰或配色关系",
            Self::Shell => "改变主动作、触发场景、轴向或轨迹节奏；仅改名、微调角度和秒数仍是同款",
            Self::Note => "只换已有事实的叙述顺序或排版；一条事实可只占一行，不扩写情境",
            Self::Template => "改变空白字段的布局或组织顺序，未提供的值用待填占位",
        }
    }
}

// No paper text, prompt, model key or rendered object is saved in the history.
static HASHER: LazyLock<std::collections::hash_map::RandomState> = LazyLock::new(Default::default);
fn digest(value: impl Hash) -> u64 {
    HASHER.hash_one(value)
}
struct Entry {
    kind: Kind,
    subject: u64,
    direction: &'static str,
    signature: Signature,
}
static HISTORY: Mutex<VecDeque<Entry>> = Mutex::new(VecDeque::new());

pub(super) const REPEAT: &str =
    "生成结果与该描述最近的作品过于相似。请保留明确要求，改用其他可辨的表现方式。";
pub(super) struct Generation {
    kind: Kind,
    subject: u64,
    direction: &'static str,
    reproduce: bool,
    pub(super) input: String,
}

impl Generation {
    pub(super) fn correction(&self, reason: &str) -> String {
        let mut input = format!(
            "{}\n请重新给出符合用户要求的完整 JSON。上次校验提示：{reason}",
            self.input
        );
        if self.kind==Kind::Shell {
            input.push_str("\n球体和外物每一帧的 at 都是经过时长除以总时长；例如六秒一轮，第三秒应填 0.5。请换算整段时间，不能把大于 1 的帧值逐个截为 1。");
        }
        if self.kind == Kind::Note && reason == REPEAT {
            let shape = match self.direction {
                "note-list" => "- [ ] <原文中的事项>\n<原文中的准备细节>",
                "note-subject" => "## <原文中的事项>\n<原文中的细节>",
                "note-person" => "事项：<原文中的事项>\n准备：<原文中的准备细节>",
                "note-when" => "<原文中的时间与事项>\n<原文中的另一项事实>",
                _ => "- <原文中的主要事项>\n- <原文中的准备或时间细节>",
            };
            input.push_str(&format!("\n用户未指定格式时，按下列版式写 JSON 的 body。尖括号只代表已给出的内容，不输出占位符，不创建事实：\n{shape}"));
        }
        input
    }

    pub(super) fn begin(
        kind: Kind,
        description: &str,
        variation: Option<&str>,
    ) -> Result<Self, String> {
        if variation.is_some_and(|v| !super::valid_variation(v)) {
            return Err("本轮生成标记无效，请重新生成。".into());
        }
        let subject = digest(description.trim());
        let history = HISTORY.lock().unwrap_or_else(|e| e.into_inner());
        let recent: Vec<_> = history
            .iter()
            .rev()
            .filter(|r| r.kind == kind && r.subject == subject)
            .take(8)
            .collect();
        let pool = kind.briefs();
        // Use unseen directions first. Once exhausted, reuse the least recently seen.
        let age = |id| {
            recent
                .iter()
                .position(|item| {
                    item.direction == id
                        || (kind == Kind::Note && item.signature.writing_layout() == Some(id))
                })
                .unwrap_or(usize::MAX)
        };
        let oldest = pool.iter().map(|b| age(b.id)).max().unwrap();
        let choices: Vec<_> = pool.iter().filter(|b| age(b.id) == oldest).collect();
        let seed = variation.map(digest).unwrap_or_else(|| {
            std::collections::hash_map::RandomState::new()
                .build_hasher()
                .finish()
        });
        let brief = choices[(seed % choices.len() as u64) as usize];
        let prescribed_motion = kind == Kind::Shell && (has_shell_timeline(description) || has_surface_action(description))
            && !["不同版本","多种","几款","换一种","几种风格"].iter().any(|word|description.contains(word));
        let reproduce = prescribed_motion || [
            "完全照抄",
            "不要任何变化",
            "不做任何变化",
            "逐字照录",
            "原样重现",
            "按原样复刻",
            "严格复刻原作",
            "保持一模一样",
        ]
        .iter()
        .any(|phrase| description.contains(phrase));
        let mut input = if kind == Kind::Shell && (prescribed_motion || exclusive_shell_scene(description).is_some() || main_gesture(description).is_some()) {
            format!("用户已选定动作：{description}\n按这段说明制作关键帧，逐项保留已给的触发场景、运动方向、目标幅度、各段时长和结束姿态。只补未给出的中间帧。")
        } else if reproduce {
            description.to_owned()
        } else {
            format!("用户要求：{description}\n本轮创作方向（仅用于用户留白处）：{}。{}。用户已经指定的动作、色彩、结构、事实和格式优先，不能与其冲突。", brief.concept, kind.difference())
        };
        if let Some(scene) = (kind == Kind::Shell).then(|| exclusive_shell_scene(description)).flatten() {
            input.push_str(&format!("\n用户仅指定一个活动场景。states 里面只写 {scene}，其余状态静止。"));
        }
        if kind==Kind::Shell && custom_ornament_brief(description) {
            input.push_str(r##"
按点名的外形原创一个 cutout。只写一个物件，它同时拥有 kind、color、size、parts、frames。双色物件先设计主轮廓，写入 ornaments[0].parts[0].points，再设计第二块，写入 ornaments[0].parts[1].points 和 color。points 是按轮廓顺序排列的 [x,y] 数对；在16×16画布上依据这次题材给出实数坐标，至少三个不共线点。各块不含 frames。只用 ornaments[0].frames 让这个整体运行，不能拆成一色一物。
球体静止时该场景的球体 frames 只写 [{"at":0},{"at":1}]；angle 只属于外物帧。"##);
        }
        if !recent.is_empty() && !reproduce {
            let previous: Vec<_> = recent
                .iter()
                .take(3)
                .filter_map(|r| pool.iter().find(|b| b.id == r.direction))
                .map(|b| b.concept)
                .collect();
            input.push_str(&format!(
                "\n近期已试方向（只作避重参考）：{}。",
                previous.join("；")
            ));
            if let Some(layout) = recent[0].signature.writing_layout() {
                if let Some(previous) = NOTES.iter().find(|brief| brief.id == layout) {
                    let label = previous
                        .concept
                        .split('：')
                        .next()
                        .unwrap_or(previous.concept);
                    input.push_str(&format!("\n上一份正文实为{label}。用户没有指定版式时，本轮必须用不同的 Markdown 结构展示同样事实，不能只改标题、空格或标点。"));
                }
            }
            if let Signature::Shell(states) = &recent[0].signature {
                let moves: Vec<_> = states
                    .iter()
                    .map(|(scene, g)| {
                        let axes: Vec<_> = ["缩放", "升降", "转角", "横移", "宽度", "高度"]
                            .into_iter()
                            .zip(&g.curves)
                            .filter(|(_, curve)| !curve.is_empty())
                            .map(|(label, _)| label)
                            .collect();
                        format!("{scene} {}", axes.join("、"))
                    })
                    .collect();
                input.push_str(&format!("\n上一款实际关键帧用到的动作：{}。围绕用户要求保留自由度，选择另一种动作构成。",moves.join("；")));
            }
        }
        Ok(Self {
            kind,
            subject,
            direction: brief.id,
            reproduce,
            input,
        })
    }

    pub(super) fn accept(&self, result: &impl Serialize) -> Result<(), String> {
        let value = serde_json::to_value(result).map_err(|_| "生成结果无法校验。")?;
        let signature = Signature::from(self.kind, &value);
        let mut entries = HISTORY.lock().unwrap_or_else(|e| e.into_inner());
        if !self.reproduce
            && entries
                .iter()
                .rev()
                .filter(|e| e.kind == self.kind && e.subject == self.subject)
                .take(8)
                .any(|e| signature.similar(&e.signature))
        {
            return Err(REPEAT.into());
        }
        if entries.len() >= 80 {
            entries.pop_front();
        }
        entries.push_back(Entry {
            kind: self.kind,
            subject: self.subject,
            direction: self.direction,
            signature,
        });
        Ok(())
    }
}

type Color = [u8; 3];
fn rgb(s: &str) -> Option<Color> {
    let bits = u32::from_str_radix(s.strip_prefix('#')?, 16).ok()?;
    Some([(bits >> 16) as u8, (bits >> 8) as u8, bits as u8])
}
fn close_colors(a: &[Color], b: &[Color]) -> bool {
    a.len() == b.len()
        && a.iter().zip(b).all(|(left, right)| {
            left.iter()
                .zip(right)
                .map(|(x, y)| x.abs_diff(*y) as u16)
                .sum::<u16>()
                < 78
        })
}

struct Gesture {
    duration: f64,
    curves: [Vec<i8>; 6],
    ornaments: Vec<OrnamentGesture>,
}

#[derive(PartialEq,Eq,PartialOrd,Ord)]
struct OrnamentGesture {
    kind: String,
    silhouette: Vec<Vec<(i8,i8)>>,
    route: Vec<(i16,i8,i16)>,
}

fn cutout_silhouette(ornament: &Value) -> Vec<Vec<(i8,i8)>> {
    ornament["parts"].as_array().into_iter().flatten().map(|part| {
        let points:Vec<_>=part["points"].as_array().into_iter().flatten().map(|p| (
            (p[0].as_f64().unwrap_or_default()/2.0).round() as i8,
            (p[1].as_f64().unwrap_or_default()/2.0).round() as i8,
        )).collect();
        // A closed polygon can begin at any vertex and run in either direction.
        let mut backward=points.clone();
        backward.reverse();
        [&points,&backward].into_iter().flat_map(|line|(0..line.len()).map(move |start|
            line[start..].iter().chain(&line[..start]).copied().collect::<Vec<_>>())).min().unwrap_or_default()
    }).collect()
}
impl Gesture {
    fn from(scene: &Value) -> Self {
        let frames = scene["frames"].as_array().expect("validated shell frames");
        let curves = [
            ("scale", 1.0, 0.009),
            ("lift", 0.0, 0.35),
            ("turn", 0.0, 0.65),
            ("shift", 0.0, 0.35),
            ("scaleX", 1.0, 0.009),
            ("scaleY", 1.0, 0.009),
        ]
        .map(|(axis, neutral, noise)| {
            let mut changes = Vec::new();
            let mut last = neutral;
            for frame in frames {
                let value = frame[axis].as_f64().unwrap_or(neutral);
                let delta: f64 = value - last;
                if delta.abs() < noise {
                    continue;
                }
                let sign = if delta > 0.0 { 1 } else { -1 };
                if changes.last() != Some(&sign) {
                    changes.push(sign);
                }
                last = value;
            }
            changes
        });
        Self {
            duration: scene["durationMs"].as_f64().unwrap_or(1.0),
            curves,
            // Compare the visible route, not the name or a minor shade change.
            // Coarse positions retain direction, crossings and full revolutions.
            ornaments: scene["ornaments"].as_array().into_iter().flatten().map(|o| {
                let mut path = Vec::new();
                for frame in o["frames"].as_array().into_iter().flatten() {
                    let sample = (
                        (frame["angle"].as_f64().unwrap_or(0.0)/30.0).round() as i16,
                        (frame["opacity"].as_f64().unwrap_or(1.0)*2.0).round() as i8,
                        (frame["turn"].as_f64().unwrap_or(0.0)/45.0).round() as i16,
                    );
                    if path.last()!=Some(&sample) {path.push(sample)}
                }
                OrnamentGesture {kind:o["kind"].as_str().unwrap_or_default().to_owned(),
                    silhouette:cutout_silhouette(o),route:path}
            }).collect(),
        }
    }
    fn similar(&self, other: &Self) -> bool {
        self.curves == other.curves && self.ornaments == other.ornaments
            && self.duration.max(other.duration) <= 2.4 * self.duration.min(other.duration)
    }
}

// Read the leading gesture rather than guardrails or secondary press instructions.
// “指针移入” describes the mouse, whereas “指针式轻颤” names a movement.
pub(super) fn main_gesture(text: &str) -> Option<&'static str> {
    if let Some(action) = surface_subject_action(text) { return Some(action) }
    let head = text.split(['；', ';']).next().unwrap_or(text);
    let boundary = ["悬停时", "按下时", "临期时", "指针移入时"]
        .iter()
        .filter_map(|term| head.find(term))
        .filter(|p| *p > 24)
        .min()
        .unwrap_or(head.len());
    let gesture = &head[..boundary];
    let families: &[(&str, &[&str])] = &[
        ("外物接力", &["交接","接力","交棒"]),
        ("星屑过境", &["彗星","流星","星屑"]),
        ("纸面传信", &["纸飞机","信封"]),
        ("提灯寻光", &["萤火虫","流萤","提灯"]),
        ("齿轮啮合", &["齿轮","钥匙"]),
        ("拨片回摆", &["拨片", "横向回摆"]),
        ("磁轨横移", &["磁轨", "滑块", "横移", "横向滑", "水平滑", "侧滑","向右平移","向左平移","侧移"]),
        ("纸褶侧收", &["纸褶", "收窄", "原宽", "横向拉伸"]),
        ("水滴着陆", &["水滴", "纵向拉长", "纵向拉伸", "落宽"]),
        (
            "分度微转",
            &["指针式", "指针微转", "指针轻颤", "分度", "止动", "刻度般"],
        ),
        (
            "左右摇摆",
            &["钟摆", "摆锤", "两侧摆", "左右摆", "左右摇", "左右交替"],
        ),
        (
            "双拍",
            &["双拍", "两次收缩", "两次轻收", "连续两次", "一强一弱"],
        ),
        (
            "弹起落地",
            &["弹簧", "回弹", "反弹", "轻跃", "弹起", "余震"],
        ),
        ("缓慢呼吸", &["呼吸", "吸气", "吐息", "潮汐", "舒展"]),
        ("键程下沉", &["键程", "键帽", "下沉", "沉下", "下压"]),
        ("悬停探身", &["探身", "斜倾", "探头", "倾身"]),
        (
            "浮动升降",
            &["浮标", "上浮", "浮起", "升降", "漂浮", "向上轻抬", "浮升"],
        ),
    ];
    families
        .iter()
        .find(|(_, words)| words.iter().any(|word| gesture.contains(word)))
        .map(|(family, _)| *family)
}
// Compare the moving subject and what it does. Mentioning a quiet centre only as a
// readability constraint does not make an unrelated sweep into an opening seam.
fn surface_subject_action(text: &str) -> Option<&'static str> {
    if wants_split(text) {return Some("球面分片重组")}
    if wants_curved_highlight(text) {return Some("曲面材质高光")}
    if wants_weighted_press(text) {return Some("整球受力回弹")}
    let pairs: &[(&str, &[&str], &[&str])] = &[
        ("留白开合", &["留白","空白","空隙","窄缝","裂隙","中缝","细缝","一道缝"], &["撑开","推开","裂开","裂出","开合","合回","合拢","张开","摊开","舒展","拉开"]),
        ("色面扩散", &["墨","色面","晕","水迹","水痕","色渍","涟漪"], &["洇开","晕开","扩散","扩张","向外铺","漫开","漾开"]),
        ("带状扫过", &["光","色带","笔带","亮痕","亮边"], &["扫过","扫出","横穿","横扫","掠过","滑过","划过"]),
        ("层面翻折", &["切面","折面","片","折痕"], &["翻开","翻转","折起","翻起","翻折","折入"]),
        ("描线显形", &["线","笔迹","轮廓"], &["描出","画出","勾出","描成","绘出","写出"]),
    ];
    for clause in text.split(['。','；',';','\n']) {
        for &(family, subjects, moves) in pairs {
            if subjects.iter().any(|s|clause.contains(s)) && moves.iter().any(|m|clause.contains(m)) {
                // For the whitespace family require both words within the same short phrase.
                if family != "留白开合" || clause.split(['，',',','：']).any(|p|
                    subjects.iter().any(|s|p.contains(s)) && moves.iter().any(|m|p.contains(m))) {
                    return Some(family)
                }
            }
        }
    }
    None
}

pub(super) fn wants_split(text: &str) -> bool {
    text.split(['，','。','；',',',';','\n']).any(|clause|
        !["不要","不用","不必","不做","无需","不分","避免","禁止","并非","不需要"].iter().any(|w|clause.contains(w)) &&
        (["分片","分裂","裂成两","分成两半","分成两片","一分为二","两半","切成两","重新拼合","错位重组"]
            .iter().any(|w|clause.contains(w)) || clause.contains("错位") && (clause.contains("重组") || clause.contains("球面"))))
}
pub(super) fn wants_curved_highlight(text: &str) -> bool {
    ["玻璃","琉璃","金属","曲面","弧面"].iter().any(|w|text.contains(w)) &&
        ["高光","反光","反射光","折光","掠光"].iter().any(|w|text.contains(w))
}
pub(super) fn wants_weighted_press(text: &str) -> bool {
    ["按压","按下","按住","轻按"].iter().any(|w|text.contains(w)) &&
        ["重量","受力","重压","重重","压扁","厚重"].iter().any(|w|text.contains(w)) &&
        ["整球","整颗","球体","球身"].iter().any(|w|text.contains(w))
}
pub(super) fn similar_shell_descriptions(new: &str, old: &str, requested: &str) -> bool {
    main_gesture(new)
        .zip(main_gesture(old))
        .is_some_and(|(a, b)| a == b && main_gesture(requested) != Some(a))
}

pub(super) fn similar_visual_descriptions(new: &str, old: &str, requested: &str) -> bool {
    // Material and a whole color relationship together catch paraphrases. A
    // user-specified material or color is not evidence that a result is stale.
    let motifs: &[&[&str]] = &[
        &["瓷釉", "青瓷", "瓷器", "陶瓷"],
        &["航显", "航站楼", "机场屏"],
        &["拉丝", "钢仪表", "金属仪表"],
        &["双色套印", "丝网", "套版", "套色印刷"],
        &["雾玻璃", "雾面玻璃", "磨砂玻璃"],
        &["标本", "草本档案"],
        &["丝绒", "绒布", "天鹅绒"],
        &["木纹", "木皮", "木质"],
        &["星轨", "月相", "星盘"],
    ];
    let hues: &[&[&str]] = &[
        &["钴蓝", "靛蓝", "群青", "墨蓝", "深蓝"],
        &["琥珀", "橙", "暖赭", "蜜黄"],
        &["薄荷", "青绿", "铜绿", "翠绿"],
        &["朱红", "砖红", "朱砂", "赤红"],
        &["银白", "米白", "象牙", "骨白", "瓷白"],
        &["梅紫", "丁香", "紫罗兰"],
        &["石墨", "近黑", "炭黑", "墨黑"],
        &["安全黄", "柠檬黄", "芥末黄"],
    ];
    fn mask(text: &str, words: &[&[&str]]) -> u16 {
        words.iter().enumerate().fold(0, |bits, (i, group)| {
            bits | if group.iter().any(|term| text.contains(term)) {
                1 << i
            } else {
                0
            }
        })
    }
    let material = mask(new, motifs) & !mask(requested, motifs);
    let colors = mask(new, hues) & !mask(requested, hues);
    material != 0
        && material == (mask(old, motifs) & !mask(requested, motifs))
        && colors.count_ones() >= 2
        && colors == (mask(old, hues) & !mask(requested, hues))
}
pub(super) fn shell_history(previous: &str, recent: &[super::RecentSuggestion]) -> String {
    let mut parts = Vec::new();
    for text in std::iter::once(previous).chain(recent.iter().map(|r| r.description.as_str())) {
        if let Some(main) = main_gesture(text) {
            if !parts.contains(&main) {
                parts.push(main);
            }
        }
    }
    parts.join("、")
}

#[derive(PartialEq, Eq, Clone, Copy)]
enum Unit {
    Angle,
    Length,
}

struct Extent {
    start: usize,
    end: usize,
    kind: Unit,
    value: f64,
}

fn chinese_amount(text: &str) -> Option<f64> {
    let text = text.trim_start_matches(['+', '-', '±', '负']);
    if let Ok(n) = text.parse::<f64>() {
        return Some(n);
    }
    let digit = |c| "零一二三四五六七八九".find(c).map(|index| index / 3);
    let (integer, fraction) = text.split_once('点').unwrap_or((text, ""));
    let (mut sum, mut pending) = (0, 0);
    for c in integer.chars() {
        match c {
            '十' | '百' => {
                sum += pending.max(1) * if c == '十' { 10 } else { 100 };
                pending = 0;
            }
            '两' => pending = 2,
            '半' if integer == "半" => return Some(0.5),
            _ => pending = digit(c)?,
        }
    }
    let mut n = (sum + pending) as f64;
    let mut factor = 0.1;
    for c in fraction.chars() {
        n += digit(c)? as f64 * factor;
        factor *= 0.1;
    }
    Some(n)
}

fn quantity_char(c: char) -> bool {
    c.is_ascii_digit() || ".+-±负半零一二两三四五六七八九十百点".contains(c)
}

pub(super) const SHELL_OBJECTS: &[(&str, &[&str])] = &[
    ("comet",&["彗星","流星"]), ("plane",&["纸飞机","纸翼","小飞机"]), ("envelope",&["信封"]),
    ("firefly",&["萤火虫","流萤"]), ("lantern",&["提灯","灯笼"]), ("key",&["钥匙"]),
    ("gear",&["齿轮"]), ("spark",&["星芒","火花","星屑"]),
    ("cutout",&["原创剪影","多边形剪影","自绘剪影"]),
];

fn is_surface_light_metaphor(clause: &str) -> bool {
    !["球外", "边饰", "外物", "挂件", "图标", "小物", "剪影"]
        .iter()
        .any(|w| clause.contains(w))
        && [
            "像", "如", "宛如", "仿佛", "般", "似的", "光弧", "光带", "光晕", "光束", "光尾",
            "流光", "拖尾", "微光", "高光", "球面", "球缘", "边缘",
        ]
        .iter()
        .any(|w| clause.contains(w))
}

pub(super) fn wants_legacy_ornament(text: &str) -> bool {
    text.split(['，', '。', '；', ',', ';', '\n']).any(|clause| {
        if ["不要","没有","无需","不含","不加","不用","避免","禁止","不再","不需要"].iter().any(|w|clause.contains(w)) {
            return false;
        }
        if ["球外","边饰","自绘剪影","外物"].iter().any(|w|clause.contains(w)) {
            return true;
        }
        SHELL_OBJECTS.iter().any(|&(kind, words)| {
            words.iter().any(|w| clause.contains(w))
                && !((matches!(kind, "comet" | "spark") || (kind == "firefly" && !clause.contains("萤火虫")))
                    && is_surface_light_metaphor(clause))
        })
    })
}

pub(super) fn has_surface_action(text: &str) -> bool {
    wants_split(text) || wants_curved_highlight(text) || wants_weighted_press(text) ||
    ["球面","边缘","球缘","轮廓","色面","切面","光带","笔带","细线","纹","晕","墨","折面","线条","亮带","弧","留白","色块","曲线","光泽","光痕","光环","涟漪","波纹","光束","流光","高光","光弧"]
        .iter().any(|word|text.contains(word)) &&
    ["滑","扫","展开","张开","收","掠","扩","浮","退","浮现","散","显","消","隐","入","起伏","合","亮","露","移","画","描","转","流","开","压","推","慢慢","渐","胀","绕","荡","漾","呼吸","回弹","定格","巡游","汇聚"]
        .iter().any(|word|text.contains(word))
}

fn ornament_angle(text_before: &str) -> bool {
    let clause = text_before.rsplit(['。','；','\n']).next().unwrap_or(text_before);
    let item = SHELL_OBJECTS.iter().flat_map(|(_,words)|*words)
        .chain(["外物","挂件","公转","自转","绕行","沿外圈","绕球","轨道","正右","正上","正左","正下","右方","下方","左方","上方"].iter())
        .filter_map(|word|clause.rfind(word)).max();
    let ball = ["整球","球身","球体倾","球体转","主体倾","本体"]
        .iter().filter_map(|word|clause.rfind(word)).max();
    item.is_some() && item > ball
}

// Only touch a model-added size with an unambiguous diameter/size label and
// an actual ornament in the same clause. User-authored text is never rewritten.
fn ornament_sizes(text: &str) -> Vec<(usize,usize,f64)> {
    let mut sizes=Vec::new();
    for (end,symbol) in text.char_indices().filter(|(_,c)|matches!(c,'%'|'％')) {
        let prefix=text[..end].trim_end();
        let before=prefix.trim_end_matches(quantity_char);
        let digits=&prefix[before.len()..];
        if digits.is_empty() {continue}
        let clause=before.rsplit(['；',';','。','\n']).next().unwrap_or(before);
        let label=clause.rsplit(['，',',','（','(']).next().unwrap_or(clause);
        if !ornament_angle(clause) ||
            !["占球径","大小为球径","尺寸为球径","大小约球径","宽为球径","宽度为球径","宽度占球径","高度占球径","占直径","尺寸为","大小为"]
                .iter().any(|w|label.contains(w)) {continue}
        if let Some(n)=chinese_amount(digits) {sizes.push((before.len(),end+symbol.len_utf8(),n))}
    }
    sizes
}

fn fit_ornament_sizes(mut text:String, requested:&str) -> Result<String,String> {
    let sizes=ornament_sizes(&text);
    if !sizes.iter().any(|&(_,_,v)| !(6.0..=16.0).contains(&v)) {return Ok(text)}
    let user_sizes=ornament_sizes(requested);
    if !user_sizes.is_empty() || sizes.iter().any(|&(_,_,v)|!(3.0..=40.0).contains(&v)) {
        return Err("模型生成的球体动效描述超出可播放范围，请重新生成。".into())
    }
    let max=sizes.iter().map(|t|t.2).fold(0.0,f64::max);
    for (start,end,v) in sizes.into_iter().rev() {
        if !(6.0..=16.0).contains(&v) {
            let fitted=(v * (16.0/max).min(1.0)).clamp(6.0,16.0);
            text.replace_range(start..end,&format!("{}%", (fitted*10.0).round()/10.0));
        }
    }
    Ok(text)
}

fn bounded_shell_quantities(text: &str, legacy: bool) -> bool {
    for (pos,_) in text.char_indices() {
        let unit = &text[pos..];
        let before = text[..pos].trim_end();
        let (raw, context) = if let Some(following) = unit.strip_prefix("百分之") {
            (&following[..following.find(|c|!quantity_char(c)).unwrap_or(following.len())],before)
        } else {
            if !unit.starts_with(['%','％','秒']) && !unit.starts_with("毫秒") {continue}
            let context = before.trim_end_matches(quantity_char);
            (&before[context.len()..],context)
        };
        if raw.is_empty() {continue}
        let Some(n) = chinese_amount(raw) else {continue};
        if (unit.starts_with('秒') && n>8.0) || (unit.starts_with("毫秒") && n>8000.0) {return false}
        if unit.starts_with('秒') || unit.starts_with("毫秒") {continue}
        let clause = context.rsplit(['，',',','；','。','\n']).next().unwrap_or(context);
        if ["原宽的","原宽","原始宽度的","原始宽度"].iter().any(|anchor|clause.ends_with(anchor)) {
            if !(88.0..=108.0).contains(&n) {return false}
        } else if ["原高的","原高","原始高度的","原始高度"].iter().any(|anchor|clause.ends_with(anchor)) {
            let (min,max) = if legacy {(88.,108.)} else {(72.,115.)};
            if !(min..=max).contains(&n) {return false}
        } else {
            // Figure size and translation both use % of the ball diameter. Only
            // apply the translation bound when the text actually names that motion.
            let last = |words: &[&str]| words.iter().filter_map(|word|clause.rfind(word)).max();
            let vertical = last(&["上移","上抬","上浮","下移","下沉","抬升","下落","下坠","上升","下降","向上","向下","上下","纵向","垂直"]);
            let horizontal = last(&["横移","侧移","左移","右移","向左","向右","水平","横向"]);
            let travel = last(&["上移","上抬","上浮","下移","下沉","抬升","下落","下坠","上升","下降","横移","侧移","左移","右移","平移","偏移","移动"]);
            let size = ["大小","尺寸","宽度","长度","直径为","大小约","横向伸长","纵向伸长","压缩","伸展","透明度"].iter().filter_map(|word|clause.rfind(word)).max();
            let max = if !legacy && vertical > horizontal {12.0} else {4.0};
            if travel.is_some() && travel > size && n.abs()>max && !ornament_angle(clause) {return false}
        }
    }
    true
}

// Accept both ordinary prose and a compact timeline, e.g. “半秒” and “0.5 s”.
// A time, a physical amplitude, and an ending convey more than a character quota.
pub(super) fn has_shell_timeline(text: &str) -> bool {
    let mut time = false;
    let max_percent = if wants_legacy_ornament(text) {108.0} else {115.0};
    let mut amplitude = ["轨道","球外","绕球","沿球缘"].iter().any(|p|text.contains(p))
        && ["半圈","一圈","一周","四分之一圈","轨道1/"].iter().any(|p|text.contains(p));
    for (pos, _) in text.char_indices() {
        let unit = &text[pos..];
        if unit.starts_with("百分之") {
            let digits: String = unit["百分之".len()..].chars().take_while(|&c|quantity_char(c)).collect();
            amplitude |= chinese_amount(&digits).is_some_and(|v|v>0.0 && v<=max_percent);
        }
        let ms = unit.starts_with("毫秒") || unit.starts_with("ms");
        let seconds = unit.starts_with('秒') || unit.starts_with('s') && !unit.as_bytes().get(1).is_some_and(u8::is_ascii_alphabetic);
        let percent = unit.starts_with(['%','％']);
        let angle = unit.starts_with(['度','°']);
        let clock_position=unit.starts_with("点方向") || unit.starts_with("点钟");
        if !(ms || seconds || percent || angle || clock_position) {continue}
        let before = text[..pos].trim_end();
        let raw = &before[before.trim_end_matches(quantity_char).len()..];
        if raw.is_empty() {continue}
        if let Some(v) = chinese_amount(raw) {
            time |= (ms && v>0.0 && v<=8000.0) || (seconds && v>0.0 && v<=8.0);
            amplitude |= (percent && v>0.0 && v<=max_percent) || (angle && v>0.0 && (v<=8.0 || v<=720.0 && ornament_angle(before)));
            amplitude |= clock_position && (1.0..=12.0).contains(&v);
        }
    }
    time && amplitude && ["原位","原形","原状","还原","回正","归位","复位","归中","回中","回落","落回","归零","恢复","回到","回弹","持住","保持","停住","停在","停驻","定格","循环","重复","一次"]
        .iter().any(|word| text.contains(word))
}

pub(super) fn release_return_scene(text: &str) -> Option<&'static str> {
    for (name, words) in [("hover",&["移开","移出","离开","移走","划出","滑出","pointerleave"][..]),
        ("pressed",&["松开","松手","抬起鼠标","释放按键","pointerup"][..])] {
        for trigger in words {
            if let Some((_,after))=text.split_once(trigger) {
                let after:String=after.chars().take(60).collect();
                if ["归位","回原位","回到","回位","恢复","倒放","回落","回正","返回","退回","还原","复原","复位","归零"]
                    .iter().any(|word|after.contains(word)) {return Some(name)}
            }
        }
    }
    None
}

pub(super) fn custom_ornament_brief(text: &str) -> bool {
    ["原创剪影","多边形剪影","自绘剪影"].iter().any(|w|text.contains(w)) ||
        wants_legacy_ornament(text) && (two_color_request(text) || ["多色","自绘轮廓","各色块"].iter().any(|w|text.contains(w)))
        && !SHELL_OBJECTS.iter().filter(|(name,_)|*name!="cutout").any(|(_,words)|words.iter().any(|w|text.contains(w)))
}

pub(super) fn two_color_request(text:&str) -> bool {
    ["双色","两色","两种颜色","两种不同的颜色","两种不同颜色","两个颜色","两种色彩","两种配色"].iter().any(|w|text.contains(w))
        || ["球外","外圈","绕球","剪影"].iter().any(|w|text.contains(w))
            && "红橙黄绿青蓝紫白黑灰棕粉".chars().filter(|c|text.contains(*c)).take(2).count()==2
}

pub(super) fn keep_cutout_subject(mut text:String,requested:&str) -> String {
    if !custom_ornament_brief(requested) {return text}
    // Carry the user's own identifying features (including named colours) into
    // the accepted text. No catalogue of animal or object names is required.
    let parts:Vec<_>=requested.split(['，',',','。','；',';','\n']).map(str::trim)
        .filter(|s|!s.is_empty() && ["球外","绕行","绕球","画","形","剪影","颜色","色","轮廓","#"]
            .iter().any(|word|s.contains(word))).collect();
    if !parts.is_empty() {
        text.push_str("\n原创剪影按原要求绘制：");
        text.push_str(&parts.join("，"));
        text.push('。');
    }
    text
}

pub(super) fn waiting_envelope(text:&str) -> bool {
    ["等待的信封","等候的信封","信封原地等待","信封原地等候","静止的信封"].iter().any(|p|text.contains(p))
}

pub(super) fn still_ball(text:&str) -> bool {
    ["整颗球保持静止","整球保持静止","球体保持静止","球身保持静止","整颗球静止","整球静止","球身静止","球体静止","球体不动","整球不动","球身不动"].iter().any(|p|text.contains(p))
}

pub(super) fn keep_idle_direction(text:String,request:&str) -> String {
    if exclusive_shell_scene(request)!=Some("idle") {return text}
    let cutout=custom_ornament_brief(request);
    let receiver=waiting_envelope(request);
    let mut beats=Vec::new();
    for paragraph in text.lines() {
        let mut sentences=Vec::new();
        for sentence in paragraph.split(['。','；',';']).map(str::trim).filter(|s|!s.is_empty()) {
            // A named waiting receiver has no separate flight/return segment.
            if receiver && sentence.starts_with("信封") {
                let first=sentence.split(['，',',']).next().unwrap_or(sentence);
                if ["静止","固定","等待","等候","停在"].iter().any(|word|first.contains(word)) {
                    sentences.push(first.to_owned());
                }
                continue
            }
            let mut clauses=Vec::new();
            for clause in sentence.split(['，',',']).map(str::trim).filter(|s|!s.is_empty()) {
                if ["待用户操作","等待用户操作","等待点击","待鼠标移入"].iter().any(|w|clause.contains(w)) {continue}
                if receiver && clause.starts_with("信封") && ["移动","上浮","回落","滑","下沉","旋转"].iter().any(|w|clause.contains(w)) {continue}
                // Discard the model's per-beat part scaling/articulation. Keep
                // its chosen colours, phase times and whole-object route.
                if cutout && (sentence.contains('秒') || sentence.contains('拍')) && !clause.contains('秒')
                    && !["方向","正右","正左","正上","正下","环绕","沿轨道","顺时针","逆时针","整球","球体"].iter().any(|w|clause.contains(w))
                    && (clause.contains(['%','％']) || ["收拢","逐渐展开","微翘","下垂","微斜","微颤"].iter().any(|w|clause.contains(w))) {continue}
                clauses.push(clause);
            }
            if !clauses.is_empty() {sentences.push(clauses.join("，"))}
        }
        if !sentences.is_empty() {beats.push(format!("{}。",sentences.join("；")))}
    }
    let mut result=beats.join("\n");
    if exclusive_shell_scene(&result)!=Some("idle") || !result.contains("循环") {
        result.insert_str(0,"只在待机时自动循环。\n");
    }
    if receiver { result.push_str("\n信封原地等待，保持可见。"); }
    if cutout {result.push_str("\n各色块组成一件固定剪影，沿同一轨道一起运动。");}
    if still_ball(request) && !still_ball(&result) {result.push_str("球体保持静止。")}
    result
}

pub(super) fn keep_requested_release(mut text:String, request:&str) -> Result<String,String> {
    let Some(scene)=release_return_scene(request) else {return Ok(text)};
    if exclusive_shell_scene(request)!=Some(scene) {return Ok(text)}
    if release_return_scene(&text)==Some(scene) {return Ok(text)}
    let error=||super::suggestion_format_error(super::SuggestionTarget::Shell,"请保留用户写明的退出时机，移开或松手后才归位");
    if ["自动回弹","自动回位","定时回","无需移开","提前回弹"].iter().any(|word|request.contains(word)) {return Err(error())}
    // Remove only a conflicting timed return at the end of a single interaction.
    // Never supply an entry trajectory: its geometry and timing must be the model's.
    let return_word=["回弹","回到原","沿原路回","缓慢回位","恢复至原","自动归位","回归原"]
        .iter().filter_map(|w|text.find(w)).min().ok_or_else(error)?;
    let before=&text[..return_word];
    let clause_start=before.rfind(['，',',','。','；',';','\n']).map(|i|i+text[i..].chars().next().unwrap().len_utf8()).unwrap_or(0);
    let last=&before[clause_start..];
    let start = ["随后","然后","接着","再"].iter().filter_map(|w|last.rfind(w)).max()
        .map_or(clause_start,|i|clause_start+i);
    let mut prefix=text[..start].trim_end_matches(|c:char| c.is_whitespace() || "。；;，,".contains(c));
    if let Some(i)=prefix.rfind(['，',',','；',';','。','\n']) {
        let pause=prefix[i..].trim_start_matches(|c:char| c.is_whitespace() || "。；;，,".contains(c));
        if pause.starts_with("保持") || pause.starts_with("停留") {prefix=prefix[..i].trim_end()}
    }
    if prefix.is_empty() || !has_shell_timeline(&format!("{prefix}，保持末姿")) {return Err(error())}
    let end=prefix.len();
    text.truncate(end);
    text.push_str(if scene=="hover" {"。\n指针停在球上时保持末姿。移开后，从当前位置沿入场路径回到原位。"}
        else {"。\n按住时保持末姿，松手后回到原位。"});
    Ok(text)
}

pub(super) fn exclusive_shell_scene(text: &str) -> Option<&'static str> {
    const SCENES: &[(&str, &[&str])] = &[
        ("hover",&["悬停","移入","移出","鼠标经过"]), ("pressed",&["按下","按住","松手"]),
        ("idle",&["日常","待机","无人操作"]), ("empty",&["空闲"]), ("upcoming",&["下一件"]),
        ("focus",&["专注"]), ("deadline",&["临期","临近截止"]), ("due",&["到期"]),
    ];
    let clauses = || text.split(['，',',','。','；',';','\n']);
    let mut chosen = None;
    for clause in clauses() {
        let Some((_, tail)) = clause.split_once("只在").or_else(||clause.split_once("仅在")) else {continue};
        for &(name,words) in SCENES {
            if words.iter().any(|word|tail.contains(word)) {
                if chosen.is_some_and(|prev|prev!=name) {return None}
                chosen = Some(name);
            }
        }
    }
    let scene = chosen.or_else(||release_return_scene(text)).or_else(||
        ["无人操作","日常待机","待机"].iter().any(|name|text.contains(name)).then_some("idle"))?;
    // “只在悬停时横移，按下时则下沉” still asks for two active scenes.
    for clause in clauses() {
        if ["静止","静置","无动效","不播放","无动作","不动"].iter().any(|word|clause.contains(word)) {continue}
        if SCENES.iter().any(|(name,words)|*name!=scene && words.iter().any(|word| clause.contains(word))) {return None}
    }
    Some(scene)
}

pub(super) fn surface_scenes(text: &str) -> Vec<&'static str> {
    if let Some(scene) = exclusive_shell_scene(text) {return vec![scene]}
    let triggers: &[(&str, &[&str])] = &[
        ("idle",&["日常","待机","无人操作","平时","闲置时"]),
        ("empty",&["空闲","没有待办时"]),("upcoming",&["下一件"]),("focus",&["专注"]),
        ("deadline",&["临期","临近截止"]),("due",&["到期"]),
        ("hover",&["悬停","指针移入","鼠标移入","鼠标停留","鼠标经过","指针停留"]),
        ("pressed",&["按下","按住","按压","轻按时","轻按的瞬间","点击时"]),
    ];
    let mut scenes = Vec::new();
    for &(scene, words) in triggers {
        if text.split(['。','；','，',',',';','\n']).any(|clause| {
            words.iter().any(|w|clause.contains(w)) &&
            !["保持静止","不播放","无动效","无动作","保持原样","不做任何动作","专注阅读","不影响专注","中心空闲"].iter().any(|w|clause.contains(w))
        }) {scenes.push(scene)}
    }
    let first = text.split(['。','；',';','\n']).next().unwrap_or(text);
    // A full untriggered opening action followed by “悬停时……” supplies a daily loop plus an override.
    if scenes.is_empty() || (!scenes.contains(&"idle") && !text.starts_with("只在") &&
        !triggers.iter().any(|(_,words)|words.iter().any(|w|first.contains(w))) && has_surface_action(first) &&
        !["静止","静置","不动"].iter().any(|w|first.contains(w))) {
        scenes.insert(0,"idle");
    }
    scenes
}

fn unsupported_extents(text: &str) -> Vec<Extent> {
    let numeric =
        |c: char| c.is_ascii_digit() || ".+-±负半零一二两三四五六七八九十百点".contains(c);
    let mut spans = Vec::new();
    let units = [
        ("厘米", Unit::Length),
        ("公分", Unit::Length),
        ("毫米", Unit::Length),
        ("英寸", Unit::Length),
        ("寸", Unit::Length),
        ("cm", Unit::Length),
        ("mm", Unit::Length),
        ("度", Unit::Angle),
        ("°", Unit::Angle),
    ];
    for (pos, _) in text.char_indices() {
        let rest = &text[pos..];
        let Some(&(token, kind)) = units.iter().find(|(unit, _)| {
            rest.get(..unit.len())
                .is_some_and(|s| s.eq_ignore_ascii_case(unit))
        }) else {
            continue;
        };
        let prefix = text[..pos].trim_end();
        let before = prefix.trim_end_matches(numeric);
        let raw = &prefix[before.len()..];
        if raw.is_empty() {
            continue;
        }
        let Some(value) = chinese_amount(raw) else {
            continue;
        };
        if kind == Unit::Angle && (value <= 8.0 || value <= 720.0 && ornament_angle(before)) {
            continue;
        }
        let prior = before.trim_end();
        let start = ["大约", "约为", "将近", "大概", "约"]
            .iter()
            .find_map(|term| prior.strip_suffix(term))
            .map(|s| s.trim_end().len())
            .unwrap_or(prior.len());
        let mut end = pos + token.len();
        if kind == Unit::Length {
            for suffix in ["的高度", "高度"] {
                if text[end..].starts_with(suffix) {
                    end += suffix.len();
                    break;
                }
            }
        }
        spans.push(Extent {
            start,
            end,
            kind,
            value,
        });
    }
    spans
}

pub(super) fn feasible_shell_description(text: String, requested: &str) -> Result<String, String> {
    let text=fit_ornament_sizes(text,requested)?;
    if !bounded_shell_quantities(&text, wants_legacy_ornament(requested) || wants_legacy_ornament(&text)) {
        return Err("模型生成的球体动效描述超出可播放范围，请重新生成。".into());
    }
    let spans = unsupported_extents(&text);
    if spans.is_empty() {
        return Ok(text);
    }
    let explicit = unsupported_extents(requested);
    let mut result = String::new();
    let mut copied = 0;
    for span in spans {
        if explicit
            .iter()
            .any(|e| e.kind == span.kind && (e.value - span.value).abs() < 0.00001)
        {
            return Err("模型生成的球体动效描述超出可播放范围，请重新生成。".into());
        }
        result.push_str(&text[copied..span.start]);
        result.push_str(match span.kind {
            Unit::Angle => "一个小角度",
            Unit::Length if result.ends_with(['至', '到']) => {
                let clause = result.rsplit(['，', '。', '；']).next().unwrap_or(&result);
                if ["下沉", "下降", "下移", "下落", "向下"]
                    .iter()
                    .any(|word| clause.contains(word))
                {
                    "略低的位置"
                } else {
                    "略高的位置"
                }
            }
            Unit::Length => "一小段",
        });
        copied = span.end;
    }
    result.push_str(&text[copied..]);
    Ok(result)
}

enum Signature {
    Shell(BTreeMap<String, Gesture>),
    Visual(u64, Vec<Color>),
    Writing(Vec<u8>, HashSet<u64>),
}
impl Signature {
    fn writing_layout(&self) -> Option<&'static str> {
        let Self::Writing(rows, _) = self else {
            return None;
        };
        if rows.contains(&7) {
            Some("note-list")
        } else if rows.contains(&6) {
            Some("note-person")
        } else if rows.contains(&1) {
            Some("note-subject")
        } else if rows.contains(&2) {
            Some("note-bullets")
        } else {
            Some("note-when")
        }
    }
    fn from(kind: Kind, v: &Value) -> Self {
        match kind {
            Kind::Shell => Self::Shell(
                v["states"]
                    .as_object()
                    .expect("validated shell states")
                    .iter()
                    .map(|(k, scene)| (k.clone(), Gesture::from(scene)))
                    .collect(),
            ),
            Kind::Note | Kind::Template => {
                let body = v["body"].as_str().unwrap_or_default();
                let mut outline = Vec::new();
                for line in body.lines().map(str::trim).filter(|l| !l.is_empty()) {
                    let mark = if line.starts_with("- [") || line.starts_with("* [") {
                        7
                    } else if line.starts_with('#') {
                        1
                    } else if line.starts_with('|') {
                        4
                    } else if line.starts_with('>') {
                        5
                    } else if line
                        .split_once(['：', ':'])
                        .is_some_and(|(label, _)| label.chars().count() <= 10)
                    {
                        6
                    } else if line.starts_with("- ") || line.starts_with("* ") {
                        2
                    } else if line
                        .split_once('.')
                        .is_some_and(|(n, _)| n.parse::<u16>().is_ok())
                    {
                        3
                    } else {
                        0
                    };
                    // Two plain lines and one sentence read differently when a note is short.
                    if outline.len() < 32
                        && (outline.last() != Some(&mark)
                            || outline.len() < 2
                            || outline[outline.len() - 2] != mark)
                    {
                        outline.push(mark);
                    }
                }
                let words = super::normalized_suggestion(body);
                Self::Writing(outline, words.windows(3).map(digest).collect())
            }
            Kind::Palette => Self::Visual(
                0,
                v["colors"]
                    .as_object()
                    .into_iter()
                    .flatten()
                    .filter_map(|(_, v)| rgb(v.as_str()?))
                    .collect(),
            ),
            Kind::Preset | Kind::Ball => {
                let mut colors = Vec::new();
                let composition = if kind == Kind::Preset {
                    serde_json::json!([
                        v["style"],
                        v["appearance"]["ornament"],
                        v["appearance"]["accent"],
                        v["appearance"]["intensity"]
                    ])
                } else {
                    serde_json::json!([
                        v["base"]["shape"],
                        v["base"]["material"],
                        v["base"]["style"],
                        v["layers"],
                        v["layout"]
                    ])
                };
                let forms = visual_shape(&composition, &mut colors);
                Self::Visual(digest(forms.to_string()), colors)
            }
        }
    }
    fn similar(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Shell(a), Self::Shell(b)) => similar_motion(a, b),
            (Self::Visual(a, x), Self::Visual(b, y)) => a == b && close_colors(x, y),
            (Self::Writing(a, x), Self::Writing(b, y)) => {
                let n = x.len().min(y.len());
                // A short factual note has very few words the model is free to replace.
                // Changing between a sentence and a checklist is a valid alternative.
                if n < 48 && a != b {
                    return false;
                }
                (n > 0 && x.intersection(y).count() * 100 >= n * if a == b { 49 } else { 80 })
                    || n == 0 && x == y && a == b
            }
            _ => false,
        }
    }
}
fn similar_motion(a: &BTreeMap<String, Gesture>, b: &BTreeMap<String, Gesture>) -> bool {
    // A loop inherited from idle is what the desktop usually shows. One decorative
    // hover or deadline override should not disguise an otherwise identical work.
    let inherited = ["idle", "empty", "upcoming", "focus", "deadline"];
    let mut same = 0;
    let mut visible = 0;
    for name in inherited {
        match (
            a.get(name).or_else(|| a.get("idle")),
            b.get(name).or_else(|| b.get("idle")),
        ) {
            (None, None) => (),
            (x, y) => {
                visible += 1;
                same += usize::from(x.zip(y).is_some_and(|(l, r)| l.similar(r)));
            }
        }
    }
    if visible != 0 && same >= 4 && same * 5 >= visible * 4 {
        return true;
    }
    if same != visible {
        return false;
    }
    ["hover", "pressed", "due"]
        .iter()
        .all(|key| match (a.get(*key), b.get(*key)) {
            (None, None) => true,
            (Some(g), Some(p)) => g.similar(p),
            _ => false,
        })
}
fn visual_shape(value: &Value, colors: &mut Vec<Color>) -> Value {
    match value {
        Value::Object(o) => Value::Object(
            o.iter()
                .filter(|(k, _)| k.as_str() != "id")
                .map(|(k, v)| (k.clone(), visual_shape(v, colors)))
                .collect(),
        ),
        Value::Array(a) => Value::Array(a.iter().map(|v| visual_shape(v, colors)).collect()),
        Value::String(s) if rgb(s).is_some() => {
            colors.push(rgb(s).unwrap());
            Value::Null
        }
        Value::Number(n) => Value::from((n.as_f64().unwrap_or(0.0) / 5.0).round() as i64),
        v => v.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn duplicate_model_replies_are_corrected_once_in_the_production_loop() {
        let note = |body: &str| {
            serde_json::to_vec(&json!({"choices":[{"message":{"content":
            json!({"title":"会议记录","body":body}).to_string()}}]}))
            .unwrap()
        };
        let original = note("## 本周安排\n- 整理需求清单\n- 汇总验收意见");
        let changed = note("| 阶段 | 需确认的内容 |\n| --- | --- |\n| 计划 | 待填写 |");
        tauri::async_runtime::block_on(async {
            for (kind, prompt) in [
                (Kind::Template, "自定义一份例会记录模板"),
                (Kind::Note, "做一份简短的例会笔记"),
            ] {
                super::super::generate_varied(
                    kind,
                    prompt,
                    Some("a"),
                    super::super::parse_paper_draft,
                    |_| std::future::ready(Ok(original.clone())),
                )
                .await
                .unwrap();
                let mut calls = 0;
                let result = super::super::generate_varied(
                    kind,
                    prompt,
                    Some("b"),
                    super::super::parse_paper_draft,
                    |input| {
                        calls += 1;
                        assert!(input.contains(prompt));
                        if calls == 2 {
                            assert!(input.contains(REPEAT));
                        }
                        std::future::ready(Ok(if calls == 1 {
                            original.clone()
                        } else {
                            changed.clone()
                        }))
                    },
                )
                .await
                .unwrap();
                assert_eq!(calls, 2);
                assert!(result.body.starts_with('|'));
                let mut repeated = 0;
                let failed = super::super::generate_varied(
                    kind,
                    prompt,
                    Some("c"),
                    super::super::parse_paper_draft,
                    |_| {
                        repeated += 1;
                        std::future::ready(Ok(changed.clone()))
                    },
                )
                .await;
                assert_eq!(failed.err().as_deref(), Some(REPEAT));
                assert_eq!(repeated, 2);
            }
        });
    }

    #[test]
    fn screenshot_suggestions_reusing_the_pointer_gesture_are_near_duplicates() {
        let first = "日常循环中，整球每4秒完成一次指针式轻颤：前0.5秒缩至97%并顺时针转3度，静止1秒；随后0.8秒回正、逆时针微转2度，停顿1.2秒，节拍清晰可读。临期时只播放一次。按下时0.25秒缩至86%。";
        let second = "悬笺球以“指针微转”为节拍核心。日常状态下，每2.4秒完成一次轻微旋转：先向顺时针偏转4度，用0.35秒缓慢到位，随后静止约1.6秒，再以0.3秒回正；整球缩放保持在原尺寸94%，不做竖向位移。按下时缩至86%。";
        assert!(similar_shell_descriptions(first, second, ""));
        assert!(!similar_shell_descriptions(
            "像浮标一样缓缓上浮再回落，直线上下起伏。",
            second,
            ""
        ));
        assert!(!similar_shell_descriptions(
            first,
            second,
            "用户指定指针微转，只调整触发场景"
        ));
        let history = [super::super::RecentSuggestion {
            description: second.into(),
            direction_id: None,
        }];
        let (brief, _, input) = super::super::suggestion_prompt(
            super::super::SuggestionTarget::Shell,
            "",
            "same_seed",
            first,
            &history,
        );
        assert_ne!(brief.id, "shell-tick");
        assert!(input.contains("分度微转") && !input.contains("86%"));
    }

    #[test]
    fn repeated_shell_is_rejected_after_renaming_retiming_or_an_extra_minor_state() {
        let pulse = |key: &str, mid: f64, ms: u16| json!({"durationMs":ms,"frames":[{"at":0},{"at":0.4,key:mid},{"at":1}]});
        let a = json!({"name":"指针","states":{"idle":pulse("turn",3.0,2400)}});
        let b = json!({"name":"新名称","states":{"idle":pulse("turn",4.0,2750),"pressed":pulse("scale",0.90,200)}});
        let c = json!({"name":"起浮","states":{"idle":pulse("lift",-3.0,2400)}});
        let hover = json!({"name":"只在悬停时升起","states":{"hover":pulse("lift",-2.0,640)}});
        let work =
            Generation::begin(Kind::Shell, "给我一种做周报时用的球体反馈", Some("first")).unwrap();
        work.accept(&a).unwrap();
        assert_eq!(work.accept(&b), Err(REPEAT.into()));
        let next =
            Generation::begin(Kind::Shell, "给我一种做周报时用的球体反馈", Some("first")).unwrap();
        assert_ne!(next.direction, work.direction);
        next.accept(&c).unwrap();
        next.accept(&hover).unwrap();
    }

    #[test]
    fn new_axes_and_orbiting_objects_are_part_of_the_visible_motion_signature() {
        let sample=|axis:&str,amount:f64|json!({"states":{"idle":{"durationMs":1600,
            "frames":[{"at":0},{"at":0.4,axis:amount},{"at":1}]}}});
        let slide=Signature::from(Kind::Shell,&sample("shift",2.0));
        assert!(!slide.similar(&Signature::from(Kind::Shell,&sample("scaleX",1.06))));
        let orbit=|kind:&str,angle:f64|json!({"states":{"idle":{"durationMs":1600,
            "frames":[{"at":0},{"at":1}],"ornaments":[{"kind":kind,"color":"#DBE2FF","size":12,
                "frames":[{"at":0,"angle":0},{"at":1,"angle":angle}]}]}}});
        let first=Signature::from(Kind::Shell,&orbit("plane",360.0));
        assert!(first.similar(&Signature::from(Kind::Shell,&orbit("plane",360.0))));
        assert!(!first.similar(&Signature::from(Kind::Shell,&orbit("plane",-360.0))));
        assert!(!first.similar(&Signature::from(Kind::Shell,&orbit("envelope",360.0))));
        let cutout=|points:Value| {
            let mut data=orbit("cutout",360.0);
            data["states"]["idle"]["ornaments"][0]["parts"]=json!([{"points":points}]);
            Signature::from(Kind::Shell,&data)
        };
        let boat=cutout(json!([[0,10],[15,10],[10,15],[3,15]]));
        assert!(boat.similar(&cutout(json!([[10,15],[15,10],[0,10],[3,15]]))));
        assert!(!boat.similar(&cutout(json!([[1,1],[15,1],[8,15]]))));
    }

    #[test]
    fn work_signatures_cover_real_color_geometry_and_document_structure() {
        let kiln = "象牙底的青瓷搭配朱砂印，瓷釉只在上沿透出一点光。";
        let retold = "边缘保留陶瓷反光，砖红作为动作色，在瓷白的留白上识别按钮。";
        assert!(similar_visual_descriptions(kiln, retold, ""));
        assert!(!similar_visual_descriptions(kiln, retold, "就要青瓷和朱砂"));
        assert!(!similar_visual_descriptions(
            kiln,
            "稿纸的象牙底和朱红标记",
            ""
        ));
        let memo = |body: &str| Signature::from(Kind::Note, &json!({"title":"交接","body":body}));
        let original = memo("周四14点评审桌面设置\n界面稿由张宁准备");
        assert!(original.similar(&memo("周四 14 点评审桌面设置。\n界面稿由张宁准备。")));
        assert!(!original.similar(&memo("- [ ] 周四14点评审桌面设置\n界面稿由张宁准备")));
        assert!(!original.similar(&memo("事项：周四14点评审桌面设置\n准备：界面稿由张宁准备")));
        let similar = |kind, a: &Value, b: &Value| {
            Signature::from(kind, a).similar(&Signature::from(kind, b))
        };
        let palette = |n, c| json!({"name":n,"colors":{"button":c,"ink":"#010305"}});
        assert!(similar(
            Kind::Palette,
            &palette("a", "#127060"),
            &palette("b", "#157264")
        ));
        assert!(!similar(
            Kind::Palette,
            &palette("a", "#127060"),
            &palette("b", "#CC7720")
        ));
        let surface = |n, id, c, rx| {
            json!({"name":n,"base":{"shape":"circle"},"layers":[{"id":id,
            "geometry":{"kind":"ellipse","cx":50,"cy":50,"rx":rx,"ry":46},"paint":{"type":"solid","color":c}}]})
        };
        assert!(similar(
            Kind::Ball,
            &surface("a", "layer-a", "#123456", 45),
            &surface("b", "layer-b", "#133656", 46)
        ));
        assert!(!similar(
            Kind::Ball,
            &surface("a", "layer-a", "#123456", 45),
            &surface("b", "layer-b", "#EEDA97", 48)
        ));
        let preset = |intensity, accent| json!({"style":"glow","appearance":{"ornament":"halo","intensity":intensity,"accent":accent}});
        assert!(similar(
            Kind::Preset,
            &preset(50, "#112233"),
            &preset(51, "#152335")
        ));
        assert!(!similar(
            Kind::Preset,
            &preset(25, "#112233"),
            &preset(75, "#112233")
        ));
        for kind in [Kind::Note, Kind::Template] {
            let list = json!({"title":"行动","body":"## 待办\n- 评审当天的清单\n- 更新交付跟踪表"});
            let renamed = json!({"title":"换个名字","body":list["body"]});
            let table = json!({"title":"交接","body":"| 阶段 | 跟进人 | 确认条件 |\n| --- | --- | --- |\n| 验收 | 待填写 | 待确认 |"});
            assert!(similar(kind, &list, &renamed));
            assert!(!similar(kind, &list, &table));
        }
    }

    #[test]
    fn repeated_generation_rotates_within_the_same_subject_and_respects_explicit_reproduction() {
        for kind in [
            Kind::Note,
            Kind::Template,
            Kind::Palette,
            Kind::Preset,
            Kind::Ball,
            Kind::Shell,
        ] {
            assert!(
                Generation::begin(kind, "保持已给出的事实或颜色", Some("invalid token!")).is_err()
            );
            let work = Generation::begin(kind, "保持已给出的事实或颜色", Some("a")).unwrap();
            assert!(
                work.input.contains("用户已经指定")
                    && work.input.contains("保持已给出的事实或颜色")
            );
        }
        let a = Generation::begin(Kind::Note, "逐字照录：周四开会", None).unwrap();
        let note = json!({"title":"会议","body":"周四开会"});
        a.accept(&note).unwrap();
        a.accept(&note).unwrap();
        assert!(!a.input.contains("本轮创作方向"));
        let same_prompt = "组织会议安排";
        let first = Generation::begin(Kind::Note, same_prompt, None).unwrap();
        first.accept(&note).unwrap();
        let next = Generation::begin(Kind::Note, same_prompt, None).unwrap();
        assert_ne!(first.direction, next.direction);
        Generation::begin(Kind::Template, same_prompt, None)
            .unwrap()
            .accept(&note)
            .unwrap();
    }
}
