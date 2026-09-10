from pathlib import Path
from docx import Document
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

ROOT = Path('/Users/fo9c/Documents/ChatGPT/电商AI视频平台')
FRAME_DIR = Path('/private/tmp/viral-doc')
OUT = ROOT / 'docs' / 'AI虚拟IP带货视频拆解板块说明.docx'
OUT.parent.mkdir(parents=True, exist_ok=True)

def set_cell_shading(cell, fill):
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = tc_pr.find(qn('w:shd'))
    if shd is None:
        shd = OxmlElement('w:shd')
        tc_pr.append(shd)
    shd.set(qn('w:fill'), fill)

def set_cell_borders(cell, color='D9D9D9', size='6'):
    tc_pr = cell._tc.get_or_add_tcPr()
    borders = tc_pr.first_child_found_in('w:tcBorders')
    if borders is None:
        borders = OxmlElement('w:tcBorders')
        tc_pr.append(borders)
    for edge in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'):
        tag = 'w:' + edge
        element = borders.find(qn(tag))
        if element is None:
            element = OxmlElement(tag)
            borders.append(element)
        element.set(qn('w:val'), 'single')
        element.set(qn('w:sz'), size)
        element.set(qn('w:space'), '0')
        element.set(qn('w:color'), color)

def set_cell_padding(cell, top=100, start=120, bottom=100, end=120):
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in('w:tcMar')
    if tc_mar is None:
        tc_mar = OxmlElement('w:tcMar')
        tc_pr.append(tc_mar)
    for side, value in [('top', top), ('start', start), ('bottom', bottom), ('end', end)]:
        node = tc_mar.find(qn(f'w:{side}'))
        if node is None:
            node = OxmlElement(f'w:{side}')
            tc_mar.append(node)
        node.set(qn('w:w'), str(value))
        node.set(qn('w:type'), 'dxa')

def set_run_font(run, size=None, bold=False, color='000000', italic=False):
    run.font.name = 'Hei'
    run._element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'), 'Hei')
    run._element.get_or_add_rPr().rFonts.set(qn('w:ascii'), 'Hei')
    run._element.get_or_add_rPr().rFonts.set(qn('w:hAnsi'), 'Hei')
    if size:
        run.font.size = Pt(size)
    run.bold = bold
    run.italic = italic
    run.font.color.rgb = RGBColor.from_string(color)

def style_paragraph(paragraph, before=0, after=6, line=1.15):
    fmt = paragraph.paragraph_format
    fmt.space_before = Pt(before)
    fmt.space_after = Pt(after)
    fmt.line_spacing = line

def add_body(doc, text):
    p = doc.add_paragraph()
    style_paragraph(p, after=8)
    r = p.add_run(text)
    set_run_font(r, 10.5)
    return p

def add_heading(doc, text, level=1):
    p = doc.add_paragraph(style=f'Heading {level}')
    style_paragraph(p, before=12 if level == 1 else 8, after=6)
    r = p.add_run(text)
    set_run_font(r, 15 if level == 1 else 12, bold=True)
    return p

def add_table(doc, headers, rows, widths=None):
    table = doc.add_table(rows=1, cols=len(headers))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    for i, header in enumerate(headers):
        cell = table.rows[0].cells[i]
        cell.text = ''
        set_cell_shading(cell, '1F3A5F')
        set_cell_borders(cell)
        set_cell_padding(cell)
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        style_paragraph(p, after=0)
        r = p.add_run(header)
        set_run_font(r, 9.5, bold=True, color='FFFFFF')
        if widths:
            cell.width = Inches(widths[i])
    for ridx, row in enumerate(rows):
        cells = table.add_row().cells
        for i, value in enumerate(row):
            cell = cells[i]
            cell.text = ''
            set_cell_shading(cell, 'F3F6FA' if ridx % 2 else 'FFFFFF')
            set_cell_borders(cell)
            set_cell_padding(cell)
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            if widths:
                cell.width = Inches(widths[i])
            p = cell.paragraphs[0]
            style_paragraph(p, after=0, line=1.1)
            r = p.add_run(str(value))
            set_run_font(r, 9.2)
    doc.add_paragraph().paragraph_format.space_after = Pt(2)
    return table

def add_image_with_caption(doc, image_path, caption, description):
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    style_paragraph(p, before=4, after=3)
    run = p.add_run()
    run.add_picture(str(image_path), width=Inches(6.45))
    try:
        inline = run._r.xpath('.//wp:docPr')[0]
        inline.set('descr', description[:250])
        inline.set('title', caption[:120])
    except Exception:
        pass
    cp = doc.add_paragraph()
    cp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    style_paragraph(cp, after=3)
    cr = cp.add_run(caption)
    set_run_font(cr, 9, bold=True, color='1F3A5F')
    add_body(doc, description)

doc = Document()
section = doc.sections[0]
section.top_margin = Inches(0.7)
section.bottom_margin = Inches(0.65)
section.left_margin = Inches(0.78)
section.right_margin = Inches(0.78)

styles = doc.styles
for style_name, size in [('Normal', 10.5), ('Title', 22), ('Heading 1', 15), ('Heading 2', 12)]:
    style = styles[style_name]
    style.font.name = 'Hei'
    style._element.rPr.rFonts.set(qn('w:eastAsia'), 'Hei')
    style.font.color.rgb = RGBColor(0, 0, 0)
    style.font.size = Pt(size)

# The built-in Word Title style carries a blue bottom rule in the default
# template. Remove it so the title remains a clean black heading.
title_ppr = styles['Title']._element.get_or_add_pPr()
title_border = title_ppr.find(qn('w:pBdr'))
if title_border is not None:
    title_ppr.remove(title_border)

title = doc.add_paragraph(style='Title')
style_paragraph(title, after=10)
r = title.add_run('AI虚拟IP带货视频拆解板块说明')
set_run_font(r, 22, bold=True)

sub = doc.add_paragraph()
style_paragraph(sub, after=12)
r = sub.add_run('对标视频：AI做的虚拟IP，一个月卖货4000万')
set_run_font(r, 11, color='5A6B80')

add_body(doc, '本文用于说明对标视频的主要内容板块、画面证据和后续 AI 深度解析应输出的结果。板块时间为基于代表性截图的近似范围，精确边界应由镜头切分、口播时间码和多模态模型复核后确定。')

add_heading(doc, '一 结论概览', 1)
add_body(doc, '这条视频不是单纯展示一个 AI 生成结果，而是把结果、样片、真人解释、产品界面、技术流程、数据验证和方法论回流串成一条完整的商业说明链。观看者先被结果吸引，再通过视觉样片和真实访谈建立信任，最后看到可以执行的生产与复用方法。')

add_heading(doc, '二 视频主要板块', 1)
blocks = [
    ('1', '结果钩子与人物观点', '约 00:00–00:50', '真人出镜提出结果、真假反差或增长问题，建立继续观看的理由。', '识别开场承诺、核心问题、目标受众和情绪驱动。'),
    ('2', '样片与前后对比证据', '约 00:50–02:20', '展示虚拟人物、服装变化、人物替换和不同形象效果，用画面证明能力不是口号。', '识别主体变化、前后状态、画面证据和可替换素材。'),
    ('3', '真人访谈与案例解释', '约 02:20–03:30', '通过现场对谈、提问和解释补充案例背景，承担可信度和经验传递。', '识别说话人、观点关系、案例条件和可信度来源。'),
    ('4', '产品与能力演示', '约 03:30–05:10', '出现工作台、模型界面、文件列表和生成结果，展示从输入到输出的实际操作链路。', '识别输入、处理节点、输出、界面模块和用户操作顺序。'),
    ('5', '技术与流程拆解', '约 05:10–06:40', '解释模型选择、任务节点、提示词、素材拆分和编排逻辑，回答为什么能够批量做。', '识别模型角色、任务依赖、流程顺序和不可跳过的步骤。'),
    ('6', '数据与效果验证', '约 06:40–07:50', '展示表格、文件、数量、成本或效率信息，把视觉效果转成可衡量的商业价值。', '区分视频中真实出现的数据、口播声明和仍需人工核验的数字。'),
    ('7', '方法论与经验沉淀', '约 07:50–09:10', '把单条视频拆成镜头、人物、商品、动作、场景和需求，并讨论如何形成样本与规则。', '输出整片逻辑、复刻边界、素材清单和审核条件。'),
    ('8', '企业级闭环与行动收口', '约 09:10–结束', '回到整体价值，强调拆解、学习、校准、沉淀和生产回流的闭环。', '识别最终结论、行动建议和适用场景。'),
]
add_table(doc, ['序号', '板块', '近似时间', '画面与内容作用', 'AI 深度解析应输出'], blocks, widths=[0.45, 1.3, 1.05, 2.35, 1.3])

add_heading(doc, '三 代表性原图与画面说明', 1)
frames = [
    ('01_00_00-20.jpg', '图 1 结果钩子与人物观点 00:20', '演讲者在蓝紫色背景前出镜，画面下方有强调结果或增长业务的字幕。这类画面通常承担开场承诺和观点建立。'),
    ('02_01_15.jpg', '图 2 真人访谈与现场解释 01:15', '两位参与者在工作环境中对谈，旁边可见电脑和桌面。这类画面通过真实人物关系补充案例背景与可信度。'),
    ('03_02_10.jpg', '图 3 工作台与素材库界面 02:10', '画面展示深色工作台、目录和素材文件，说明内容生产不是单次生成，而是由素材、任务和文件共同组成。'),
    ('04_03_10.jpg', '图 4 样片与前后对比 03:10', '嵌入式画面展示人物或服装变化，并以对比方式突出生成前后的差异。这是最直接的视觉能力证据。'),
    ('05_04_10.jpg', '图 5 真人观点与平台政策讨论 04:10', '真人近景讲解平台或行业问题，字幕强化正在讨论的观点。这里通常承担问题解释和商业语境补充。'),
    ('06_05_10.jpg', '图 6 结构化分析页面 05:10', '画面展示白底的分析表格和成组文字，说明视频已经从看效果进入拆方法、列结构、看数据的阶段。'),
    ('07_06_10.jpg', '图 7 文件体系与规则沉淀 06:10', '画面展示多级文件、项目目录或规则文档，表达拆解结果需要保存为可复用的样本、经验和生产资产。'),
    ('08_08_20.jpg', '图 8 总结与行动收口 08:20', '演讲者回到固定机位进行总结，画面再次强调为什么要做这套拆解以及它能带来的价值。'),
]
for index, (filename, caption, description) in enumerate(frames):
    image_path = FRAME_DIR / filename
    if image_path.exists():
        add_image_with_caption(doc, image_path, caption, description)
        if index in {1, 3, 5}:
            doc.add_page_break()

add_heading(doc, '四 对爆款视频拆解功能的直接启示', 1)
add_body(doc, '1. 镜头切分应以真实画面变化为主，不能把视频机械地按固定秒数切开。每段应保留开始时间、结束时间、代表性关键帧和镜头变化证据。')
add_body(doc, '2. 口播文稿必须与镜头时间码对齐。模型不能只看整篇文字，也不能只看单张图片，而应同时看到某个时间段的画面和该时间段正在讲的内容。')
add_body(doc, '3. 分析结果应至少包含内容板块、镜头作用、钩子、卖点、证据、人物、商品、场景、动作、界面模块、复刻边界和素材清单。')
add_body(doc, '4. 知识沉淀应对应整条视频的方法论，例如“结果证明 → 样片证据 → 技术拆解 → 数据验证 → 人工校准 → 生产回流”，不能把某一个开头或单个镜头单独保存成一条知识。')
add_body(doc, '5. 任何金额、销量、效率、平台效果和案例数字，都应标注为视频中出现的原始信息，并保留人工核验状态，不能由模型自行补全。')

add_heading(doc, '五 预期的 AI 深度解析输入与输出', 1)
add_table(doc, ['输入层', '应包含的内容', '用途'], [
    ('视频事实', '时长、尺寸、音轨、编码、关键帧时间', '建立可验证的基础事实'),
    ('镜头分段', '每段开始/结束时间、画面变化、代表性关键帧', '绑定画面证据与镜头边界'),
    ('口播文稿', '整篇转写、逐句时间码、分段口播', '识别观点、钩子、卖点与叙事推进'),
    ('上下文规则', '只允许根据输入证据判断，未知内容标为待人工校准', '避免把推断写成事实'),
], widths=[1.1, 3.55, 1.8])
add_table(doc, ['输出层', '结果内容'], [
    ('整片结构', '主要板块、剧情走向、时间码、每个板块的任务'),
    ('镜头证据', '关键帧、画面描述、对应口播、镜头类型和证据强度'),
    ('爆款机制', '开场钩子、情绪驱动、卖点安排、转化机制'),
    ('复刻清单', '必须保留、可替换、加分项、不适合复用的部分'),
    ('知识沉淀', '整条视频的逻辑、风格、内容路线、适用条件与复用边界'),
], widths=[1.25, 5.2])

add_heading(doc, '六 说明', 1)
add_body(doc, '本文中的截图均来自用户提供的原视频，仅用于说明画面板块和产品分析方向。截图时间点用于代表性展示，不替代最终 AI 深度解析产生的精确镜头时间码。')

doc.core_properties.title = 'AI虚拟IP带货视频拆解板块说明'
doc.core_properties.subject = '对标视频主要板块、截图证据与 AI 深度解析输入输出说明'
doc.core_properties.author = '鲸鱼 AI'
doc.save(OUT)
print(OUT)
