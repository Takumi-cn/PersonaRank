use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::Manager;

use rust_xlsxwriter::{Format, Workbook};

/// 前端提交的单题作答。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnswerIn {
    pub dim: String,
    pub value: u8,
    #[serde(default)]
    pub reverse: bool,
}

/// 一次计分请求：前端只负责题目归属与正反向，计算全部在 Rust 侧完成。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreRequest {
    pub id: String,
    pub scale_max: u8,
    pub answers: Vec<AnswerIn>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DimScore {
    pub key: String,
    /// 原始分：大五为总分，VIA 为平均分，DASS 为 ×2 后的分数。
    pub raw: f64,
    /// 归一化呈现分：大五与 VIA 为 0–100，DASS 为 0–42。
    pub score: f64,
    pub count: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreReport {
    pub id: String,
    pub dims: Vec<DimScore>,
}

fn round_to(value: f64, digits: i32) -> f64 {
    let factor = 10f64.powi(digits);
    (value * factor).round() / factor
}

fn expected_count(id: &str) -> Option<u32> {
    match id {
        "bffm50" => Some(10),
        "viar96" => Some(4),
        "dass21" => Some(7),
        _ => None,
    }
}

pub fn compute(request: &ScoreRequest) -> Result<ScoreReport, String> {
    if request.answers.is_empty() {
        return Err("作答为空".to_string());
    }
    if request.scale_max < 2 {
        return Err("量表刻度无效".to_string());
    }

    let id = request.id.as_str();
    let expected = expected_count(id).ok_or_else(|| format!("未知量表：{id}"))?;

    // 保持维度首次出现的顺序，方便前端直接渲染。
    let mut order: Vec<String> = Vec::new();
    let mut groups: HashMap<String, Vec<u8>> = HashMap::new();

    for answer in &request.answers {
        if answer.value > request.scale_max {
            return Err(format!(
                "作答超出范围：{} > {}",
                answer.value, request.scale_max
            ));
        }
        let adjusted = if answer.reverse {
            request.scale_max + 1 - answer.value
        } else {
            answer.value
        };
        if !groups.contains_key(&answer.dim) {
            order.push(answer.dim.clone());
        }
        groups.entry(answer.dim.clone()).or_default().push(adjusted);
    }

    for key in &order {
        let count = groups[key].len() as u32;
        if count != expected {
            return Err(format!("维度 {key} 的题目数量异常：{count}"));
        }
    }

    let mut dims = Vec::with_capacity(order.len());

    for key in order {
        let values = &groups[&key];
        let count = values.len() as u32;
        let sum: u32 = values.iter().map(|v| *v as u32).sum();

        match id {
            "dass21" => {
                let raw = (sum * 2) as f64;
                dims.push(DimScore {
                    key,
                    raw,
                    score: raw,
                    count,
                });
            }
            "viar96" => {
                let mean = sum as f64 / count as f64;
                let span = (request.scale_max - 1) as f64;
                dims.push(DimScore {
                    key,
                    raw: round_to(mean, 2),
                    score: round_to(((mean - 1.0) / span) * 100.0, 1),
                    count,
                });
            }
            _ => {
                let min = count as f64;
                let max = min * request.scale_max as f64;
                let raw = sum as f64;
                dims.push(DimScore {
                    key,
                    raw,
                    score: round_to(((raw - min) / (max - min)) * 100.0, 1),
                    count,
                });
            }
        }
    }

    Ok(ScoreReport {
        id: request.id.clone(),
        dims,
    })
}

#[tauri::command]
fn score(request: ScoreRequest) -> Result<ScoreReport, String> {
    compute(&request)
}

/// 一张工作表：表头 + 若干行（数字保持为数字，便于 Excel 统计）。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetSpec {
    pub name: String,
    pub headers: Vec<String>,
    pub rows: Vec<Vec<serde_json::Value>>,
    #[serde(default)]
    pub widths: Vec<f64>,
}

fn safe_sheet_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '[' | ']' | ':' | '*' | '?' | '/' | '\\' => ' ',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "Sheet".to_string()
    } else {
        trimmed.chars().take(31).collect()
    }
}

fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        "PersonaRank".to_string()
    } else {
        trimmed.to_string()
    }
}

/// 把前端整理好的表格写成 xlsx，落到桌面的「PersonaRank 导出」文件夹。
#[tauri::command]
fn export_xlsx(
    app: tauri::AppHandle,
    file_name: String,
    sheets: Vec<SheetSpec>,
) -> Result<String, String> {
    if sheets.is_empty() {
        return Err("没有可导出的数据".to_string());
    }

    // 桌面端导出到桌面；移动端没有“桌面”概念，落到应用数据目录
    #[cfg(desktop)]
    let base = app.path().desktop_dir().map_err(|e| e.to_string())?;
    #[cfg(mobile)]
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = base.join("PersonaRank 导出");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let mut file_name = safe_file_name(&file_name);
    if !file_name.to_lowercase().ends_with(".xlsx") {
        file_name.push_str(".xlsx");
    }
    let path = dir.join(file_name);

    write_workbook(&path, &sheets)?;
    Ok(path.to_string_lossy().to_string())
}

fn write_workbook(path: &std::path::Path, sheets: &[SheetSpec]) -> Result<(), String> {
    let mut workbook = Workbook::new();
    let header_format = Format::new().set_bold();

    for spec in sheets {
        let worksheet = workbook.add_worksheet();
        worksheet
            .set_name(safe_sheet_name(&spec.name))
            .map_err(|e| e.to_string())?;

        for (col, header) in spec.headers.iter().enumerate() {
            worksheet
                .write_string_with_format(0, col as u16, header, &header_format)
                .map_err(|e| e.to_string())?;
        }

        for (row_index, row) in spec.rows.iter().enumerate() {
            for (col, value) in row.iter().enumerate() {
                let r = (row_index + 1) as u32;
                let c = col as u16;
                match value {
                    serde_json::Value::Number(number) => {
                        worksheet
                            .write_number(r, c, number.as_f64().unwrap_or(0.0))
                            .map_err(|e| e.to_string())?;
                    }
                    serde_json::Value::String(text) => {
                        worksheet.write_string(r, c, text).map_err(|e| e.to_string())?;
                    }
                    serde_json::Value::Null => {}
                    other => {
                        worksheet
                            .write_string(r, c, other.to_string())
                            .map_err(|e| e.to_string())?;
                    }
                }
            }
        }

        for (col, width) in spec.widths.iter().enumerate() {
            worksheet
                .set_column_width(col as u16, *width)
                .map_err(|e| e.to_string())?;
        }
    }

    workbook.save(path).map_err(|e| e.to_string())
}

/// 在资源管理器里定位刚导出的文件。
#[tauri::command]
fn reveal_path(path: String) -> Result<(), String> {
    std::process::Command::new("explorer")
        .arg(format!("/select,{path}"))
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![score, export_xlsx, reveal_path])
        .run(tauri::generate_context!())
        .expect("error while running PersonaRank");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(dim: &str, value: u8, reverse: bool) -> AnswerIn {
        AnswerIn {
            dim: dim.to_string(),
            value,
            reverse,
        }
    }

    fn request(id: &str, scale_max: u8, answers: Vec<AnswerIn>) -> ScoreRequest {
        ScoreRequest {
            id: id.to_string(),
            scale_max,
            answers,
        }
    }

    #[test]
    fn bffm_max_answers_reach_full_position() {
        let dims = ["O", "C", "E", "A", "N"];
        let answers = (0..50).map(|i| answer(dims[i % 5], 5, false)).collect();
        let report = compute(&request("bffm50", 5, answers)).unwrap();
        assert_eq!(report.dims.len(), 5);
        for dim in &report.dims {
            assert_eq!(dim.count, 10);
            assert_eq!(dim.raw, 50.0);
            assert_eq!(dim.score, 100.0);
        }
    }

    #[test]
    fn bffm_reverse_items_are_flipped() {
        // 全部选 1 分：反向题换算为 5 分，总分 = 5 + 9*1 = 14。
        let mut answers: Vec<AnswerIn> = (0..9).map(|_| answer("C", 1, false)).collect();
        answers.push(answer("C", 1, true));
        let report = compute(&request("bffm50", 5, answers)).unwrap();
        assert_eq!(report.dims[0].raw, 14.0);
        assert_eq!(report.dims[0].score, 10.0);
    }

    #[test]
    fn viar_uses_mean_of_four_items() {
        let answers = vec![
            answer("CUR", 5, false),
            answer("CUR", 4, false),
            answer("CUR", 2, true),
            answer("CUR", 3, false),
        ];
        let report = compute(&request("viar96", 5, answers)).unwrap();
        // 反向题 2 分换算为 4：(5 + 4 + 4 + 3) / 4 = 4.0
        assert_eq!(report.dims[0].raw, 4.0);
        assert_eq!(report.dims[0].score, 75.0);
    }

    #[test]
    fn dass_multiplies_sum_by_two() {
        let answers: Vec<AnswerIn> = (0..7).map(|_| answer("stress", 2, false)).collect();
        let report = compute(&request("dass21", 3, answers)).unwrap();
        assert_eq!(report.dims[0].raw, 28.0);
        assert_eq!(report.dims[0].score, 28.0);
    }

    #[test]
    fn rejects_out_of_range_and_wrong_counts() {
        let too_big = vec![answer("O", 6, false); 10];
        assert!(compute(&request("bffm50", 5, too_big)).is_err());

        let too_few = vec![answer("O", 3, false); 9];
        assert!(compute(&request("bffm50", 5, too_few)).is_err());

        assert!(compute(&request("unknown", 5, vec![answer("O", 3, false)])).is_err());
    }

    #[test]
    fn writes_xlsx_workbook() {
        let path = std::env::temp_dir().join(format!("prk-xlsx-test-{}.xlsx", std::process::id()));
        let sheets = vec![SheetSpec {
            name: "汇总".to_string(),
            headers: vec!["学号".to_string(), "开放性".to_string()],
            rows: vec![vec![serde_json::json!("2026001"), serde_json::json!(72.5)]],
            widths: vec![14.0, 10.0],
        }];
        write_workbook(&path, &sheets).unwrap();
        let size = std::fs::metadata(&path).unwrap().len();
        assert!(size > 2000, "xlsx too small: {size}");
        let _ = std::fs::remove_file(&path);
    }
}
