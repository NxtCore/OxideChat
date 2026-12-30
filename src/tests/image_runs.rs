#[cfg(test)]
mod tests {
	use crate::types::*;

	mod svg {
		use super::*;

		const NAMESPACE: &str = "xmlns=\"http://www.w3.org/2000/svg\"";

		fn clean(body: &str) -> String {
			sanitize_svg(&format!("<svg {NAMESPACE} viewBox=\"0 0 20 10\">{body}</svg>")).map(|svg| svg.markup).unwrap_or_default()
		}

		#[test]
		fn artwork_pictures_fonts_and_animations_stay() {
			let kept = [
				r#"<g id="sky" transform="translate(1 2)"><path d="M0 0L1 1" fill="url(#sun)"/></g>"#,
				r##"<use href="#sky" xlink:href="#sky"/>"##,
				r#"<image href="data:image/png;base64,iVBORw0KGgo=" width="4" height="4"/>"#,
				r#"<text x="1">Tom &amp; Ana &lt;3 &#233;</text>"#,
				r#"<animate attributeName="opacity" values="0;1" dur="1s"/>"#,
				r#"<filter id="blur"><feGaussianBlur stdDeviation="2"/></filter>"#,
			];
			for element in kept {
				assert!(clean(element).contains(element), "{element}: {}", clean(element));
			}
			assert!(clean("<style>/* sky */.a{fill:url(#sun)}</style>").contains(".a{fill:url(#sun)}"));
			let fonts = "@font-face{font-family:A;src:url(data:font/woff2;base64,d09GMg==) format(\"woff2\")}.a{fill:url('#sun')}";
			let styled = clean(&format!("<style>{fonts}</style>"));
			assert!(styled.contains("url(data:font/woff2;base64,d09GMg==)") && styled.contains("url(&apos;#sun&apos;)"), "{styled}");
			assert_eq!(clean(&format!("<style><![CDATA[{fonts}]]></style>")), styled);
		}

		#[test]
		fn code_and_outside_addresses_go() {
			let refused = [
				"<script>alert(1)</script>",
				"<SCRIPT>alert(1)</SCRIPT>",
				"<svg:script xmlns:svg=\"http://www.w3.org/2000/svg\">alert(1)</svg:script>",
				"<foreignObject><body xmlns=\"http://www.w3.org/1999/xhtml\"><iframe src=\"//evil.test\"/></body></foreignObject>",
				"<rect onclick=\"alert(1)\"/>",
				"<rect ONLOAD=\"alert(1)\"/>",
				"<a href=\"javascript:alert(1)\"><path/></a>",
				"<a xlink:href=\" java&#115;cript:alert(1)\"><path/></a>",
				"<image href=\"https://evil.test/a.png\"/>",
				"<image href=\"data:image/svg+xml;base64,alert\"/>",
				"<use href=\"https://evil.test/a.svg#x\"/>",
				"<set attributeName=\"href\" to=\"javascript:alert(1)\"/>",
				"<animate attributeName=\"xlink:href\" values=\"javascript:alert(1)\"/>",
				"<rect fill=\"url(https://evil.test/a)\"/>",
				"<rect style=\"background:URL( 'https://evil.test/a' )\"/>",
				"<rect style=\"background:\\75rl(https://evil.test/a)\"/>",
				"<style>@import 'https://evil.test/a.css';</style>",
				"<style>a{background:image-set('https://evil.test/a' 1x)}</style>",
				"<style>a{background:u&#114;l(https://evil.test/a)}</style>",
				"<style><g></g>@import url(https://evil.test/a.css);</style>",
				"<style><g>a</g>a{fill:url(https://evil.test/a)}</style>",
				"<style>/*url(\"#*/a{fill:url(https://evil.test/a)}/*\")*/</style>",
				"<style>/@import;*url(\"#*/a{fill:url(https://evil.test/a)}b{content:\")\"}</style>",
				"<style>a{fill:url(\"#\n);fill:url(https://evil.test/a)\")}</style>",
				"<style>a{fill:u/**/rl(https://evil.test/a)}</style>",
			];
			for element in refused {
				let cleaned = clean(element).to_lowercase();
				assert!(cleaned.ends_with("</svg>"), "{element} broke the file: {cleaned}");
				for word in ["script", "alert", "iframe", "evil.test\"", "evil.test/a.", "url(https", "onclick", "onload", "image-set"] {
					assert!(!cleaned.contains(word), "{element} left {word}: {cleaned}");
				}
			}
			let entity = format!("<?xml version=\"1.0\"?><!DOCTYPE svg [<!ENTITY x SYSTEM \"file:///etc/passwd\">]><svg {NAMESPACE}><!-- c --><text>&x;ok</text></svg>");
			let cleaned = sanitize_svg(&entity).map(|svg| svg.markup).unwrap_or_default();
			assert!(cleaned.starts_with("<svg") && cleaned.contains("<text>ok</text>") && !cleaned.contains("ENTITY"), "{cleaned}");
		}

		#[test]
		fn a_file_that_repeats_what_goes_is_still_read_quickly() {
			for part in ["src(", "image-set(", "@import;", "url(", "/*", "url(\"#a\")"] {
				let started = std::time::Instant::now();
				clean(&format!("<style>{}</style>", part.repeat(2_000_000 / part.len())));
				assert!(started.elapsed().as_secs() < 20, "{part}: {:?}", started.elapsed());
			}
		}

		#[test]
		fn the_root_names_its_namespace_and_size() {
			let sizes = [
				("viewBox=\"0 0 1024 512\"", (1024, 512)),
				("width=\"100%\" height=\"100%\" viewBox=\"0,0,30.4,20\"", (30, 20)),
				("width=\"64px\" height=\"32\"", (64, 32)),
				("width=\"100\" viewBox=\"0 0 20 10\"", (100, 50)),
				("", (300, 150)),
			];
			for (attributes, size) in sizes {
				let svg = sanitize_svg(&format!("<svg {attributes}><path/></svg>")).unwrap_or_else(|| panic!("{attributes}"));
				assert_eq!((svg.width, svg.height), size, "{attributes}");
				assert!(svg.markup.contains(NAMESPACE) && svg.markup.contains(&format!("width=\"{}\"", size.0)), "{}", svg.markup);
				assert_eq!(sanitize_svg(&svg.markup).as_ref(), Some(&svg), "cleaning again changes nothing");
			}
		}

		#[test]
		fn files_that_are_no_complete_svg_are_refused() {
			for file in ["", "text", "<html/>", "<svg><g></svg>", "<svg><g>", "<svg/><svg/>", "<svg xmlns=\"http://www.w3.org/1999/xhtml\"/>"] {
				assert_eq!(sanitize_svg(file), None, "{file}");
			}
		}
	}

	mod code {
		use super::*;

		#[test]
		fn replies_are_read_without_what_surrounds_the_svg() {
			let reply = "Here it is:\n```svg\n<svg viewBox=\"0 0 4 4\"><path/></svg>\n```\nEnjoy";
			assert_eq!(finished_svg(reply, None).as_deref(), Some("<svg viewBox=\"0 0 4 4\"><path/></svg>"));
			for reply in ["I cannot draw that", "<svg><path/>", "</svg><svg>"] {
				assert_eq!(finished_svg(reply, None), None, "{reply}");
			}
		}

		#[test]
		fn an_unfinished_svg_can_be_shown_at_any_point() {
			let reply = "```svg\n<svg viewBox=\"0 0 4 4\"><g id=\"sun\"><circle r=\"1\"/><text>Hi</text></g><path d=\"M0 0\"/></svg>";
			let mut shown = 0;
			for end in 0..=reply.len() {
				if let Some(preview) = unfinished_svg(&reply[..end], None) {
					assert_eq!(sanitize_svg(&preview).map(|svg| svg.markup), Some(preview), "it is complete and clean");
					shown += 1;
				}
			}
			assert!(shown > 60, "{shown}");
			assert!(unfinished_svg("<svg viewBox=\"0 0 4 4\"><script>alert(1)</script><g id=\"a\"><path d=\"M", None).is_some_and(|svg| svg.contains("id=\"a\"") && !svg.contains("alert")));
		}

		#[test]
		fn photos_are_turned_the_right_way_up() -> Result<(), Box<dyn std::error::Error>> {
			let photo = |width: u32, height: u32, orientation: u8| {
				let mut bytes = std::io::Cursor::new(Vec::new());
				image::RgbImage::from_fn(width, height, |x, _| image::Rgb(if x < width / 2 { [255, 0, 0] } else { [0, 0, 255] })).write_to(&mut bytes, image::ImageFormat::Jpeg)?;
				let mut bytes = bytes.into_inner();
				let mut exif = b"\xff\xe1\x00\x22Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0".to_vec();
				exif.extend([orientation, 0, 0, 0, 0, 0, 0]);
				bytes.splice(2..2, exif);
				Ok::<_, image::ImageError>(omniference::types::ImageInput {
					bytes,
					media_type: "image/jpeg".to_owned(),
				})
			};
			for (width, height, size) in [(40, 20, (20, 40)), (2000, 1000, (768, 1536))] {
				let turned = readable_picture(&photo(width, height, 6)?).ok_or("unreadable")?;
				let turned = image::load_from_memory(&turned.bytes)?.to_rgb8();
				assert_eq!(turned.dimensions(), size);
				assert!(turned.get_pixel(size.0 / 2, 2).0[0] > 200, "the left of the stored picture is its top");
			}
			let upright = photo(40, 20, 1)?;
			assert_eq!(readable_picture(&upright).ok_or("unreadable")?.bytes, upright.bytes, "nothing to change");
			Ok(())
		}

		#[test]
		fn a_tiny_file_that_claims_a_huge_size_is_refused() -> Result<(), Box<dyn std::error::Error>> {
			let mut png = std::io::Cursor::new(Vec::new());
			image::RgbaImage::new(1, 1).write_to(&mut png, image::ImageFormat::Png)?;
			let mut bytes = png.into_inner();
			bytes[16..20].copy_from_slice(&60_000_u32.to_be_bytes());
			bytes[20..24].copy_from_slice(&60_000_u32.to_be_bytes());
			let crc = bytes[12..29].iter().fold(u32::MAX, |crc, byte| (0..8).fold(crc ^ u32::from(*byte), |crc, _| (crc >> 1) ^ (0xEDB8_8320 & (crc & 1).wrapping_neg())));
			bytes[29..33].copy_from_slice(&(!crc).to_be_bytes());
			assert_eq!(image::ImageReader::new(std::io::Cursor::new(&bytes)).with_guessed_format()?.into_dimensions()?, (60_000, 60_000));
			let picture = omniference::types::ImageInput {
				bytes,
				media_type: "image/png".to_owned(),
			};
			assert!(readable_picture(&picture).is_none());
			Ok(())
		}

		#[test]
		fn embedded_pictures_are_not_sent_and_come_back() {
			let picture = format!("data:image/png;base64,{}", "iVBO".repeat(100));
			let markup = format!("<svg><image href=\"{picture}\"/><text>data: small</text></svg>");
			let source = SvgSource::new(&markup).unwrap();
			assert!(source.code.len() < 100 && source.code.contains("data: small"), "{}", source.code);
			let changed = source.code.replace("<text>", "<text x=\"1\">");
			assert_eq!(finished_svg(&changed, Some(&source)), Some(markup.replace("<text>", "<text x=\"1\">")));
			assert!(SvgSource::new(&"x".repeat(200_001)).is_none());
		}
	}

	mod planning {
		use super::*;
		use crate::types::models::ModelListPublic;
		use crate::types::providers::{ProviderKind, ProviderSlim};
		use omniference::types::{ImageMask, ImageOperation, ImageSupport, ImageTool};
		use uuid::Uuid;

		fn listed(modalities: &[&str]) -> ModelListPublic {
				ModelListPublic {
					id: Uuid::nil(),
					model_id: "p/m".to_owned(),
					display_name: "M".to_owned(),
					capabilities: vec!["IMAGE_GENERATION".to_owned(), "IMAGE_EDITING".to_owned()],
					input_modalities: list(modalities),
					output_modalities: vec!["IMAGE".to_owned()],
					context_length: None,
					max_tokens: None,
					is_enabled: true,
					provider: ProviderSlim {
						id: Uuid::nil(),
						name: "P".to_owned(),
						kind: ProviderKind::Openrouter,
					},
					icon: None,
					description: None,
					is_favorite: false,
					budget_blocked: false,
				}
		}

		fn model(support: Option<ImageSupport>) -> ImageModel {
			ImageModel::new(listed(&[]), support, false)
		}

		fn chat_model(modalities: &[&str]) -> ImageModel {
			ImageModel::new(listed(modalities), None, true)
		}

		fn list(values: &[&str]) -> Vec<String> {
			values.iter().map(|value| (*value).to_owned()).collect()
		}

		fn nano() -> ImageModel {
			model(Some(ImageSupport {
				aspect_ratios: list(&["auto", "1:1"]),
				resolutions: list(&["1K", "4K"]),
				output_formats: list(&["png", "jpeg", "svg"]),
				backgrounds: list(&["transparent"]),
				max_images: Some(1),
				max_input_images: Some(3),
				mask: Some(ImageMask::White),
				upscale_resolutions: list(&["2K", "4K"]),
				layers: true,
				..ImageSupport::default()
			}))
		}

		fn request(action: ImageAction, output: ImageOutput) -> StartImageRunRequest {
			let typed = matches!(action, ImageAction::Generate | ImageAction::Change | ImageAction::Area);
			StartImageRunRequest {
				action,
				model_id: Uuid::nil(),
				prompt: if typed { " a cat ".to_owned() } else { String::new() },
				output,
				format: PictureFormat::default(),
				count: None,
				reference_ids: Vec::new(),
				source_id: (action != ImageAction::Generate).then(Uuid::nil),
				area: (action == ImageAction::Area).then_some(ImageArea {
					x: 0.5,
					y: 0.0,
					width: 0.5,
					height: 0.5,
				}),
			}
		}

		#[test]
		fn abilities_follow_the_options_a_model_lists() {
			let nano = nano().abilities();
			assert_eq!(nano.outputs, [ImageOutput::Image, ImageOutput::Svg]);
			assert_eq!(nano.actions.len(), 7);
			assert_eq!(nano.aspect_ratios, ["1:1"]);

			let vector = model(Some(ImageSupport {
				output_formats: list(&["svg"]),
				max_input_images: Some(1),
				..ImageSupport::default()
			}))
			.abilities();
			assert_eq!(vector.outputs, [ImageOutput::Svg]);
			assert_eq!(vector.actions, [ImageAction::Generate, ImageAction::Change, ImageAction::Vectorize]);

			let editor = model(Some(ImageSupport {
				min_input_images: Some(1),
				max_input_images: Some(1),
				..ImageSupport::default()
			}));
			assert_eq!(editor.abilities().actions, [ImageAction::Change, ImageAction::Area]);
			assert_eq!(model(None).abilities().actions, [ImageAction::Generate, ImageAction::Change, ImageAction::Area]);
		}

		#[test]
		fn a_model_without_a_prompt_does_only_what_it_is_made_for() {
			let tool = |tool| {
				model(Some(ImageSupport {
					min_input_images: Some(1),
					max_input_images: Some(1),
					output_formats: list(&["png"]),
					tool: Some(tool),
					..ImageSupport::default()
				}))
			};
			let remover = tool(ImageTool::RemoveBackground);
			assert_eq!(remover.abilities().actions, [ImageAction::Transparent]);
			assert!(tool(ImageTool::Unknown).abilities().actions.is_empty());
			let plan = ImagePlan::new(&request(ImageAction::Transparent, ImageOutput::Image), &remover, Some(ImageOutput::Image)).unwrap();
			assert_eq!((plan.prompt.as_str(), plan.options.background.as_deref(), plan.options.output_format.as_deref()), ("", None, Some("png")));
		}

		#[test]
		fn chat_models_make_svgs_and_change_their_code() {
			let writer = chat_model(&["TEXT"]);
			assert_eq!(writer.abilities().outputs, [ImageOutput::Svg]);
			assert_eq!(writer.abilities().actions, [ImageAction::Generate, ImageAction::Change]);
			let change = request(ImageAction::Change, ImageOutput::Svg);
			assert!(ImagePlan::new(&change, &writer, Some(ImageOutput::Svg)).is_ok(), "it reads the code, so no picture is needed");
			assert!(matches!(ImagePlan::new(&request(ImageAction::Generate, ImageOutput::Image), &writer, None), Err(ImageRunError::ModelUnavailable)));

			let seeing = chat_model(&["TEXT", "IMAGE"]);
			assert_eq!(seeing.abilities().actions, [ImageAction::Generate, ImageAction::Change, ImageAction::Vectorize]);
			assert!(ImagePlan::new(&request(ImageAction::Vectorize, ImageOutput::Svg), &seeing, Some(ImageOutput::Image)).is_ok());
		}

		#[test]
		fn listed_qualities_are_offered_and_sent() {
			let painter = model(Some(ImageSupport {
				qualities: list(&["auto", "low", "high"]),
				max_images: Some(4),
				output_formats: list(&["png", "svg"]),
				..ImageSupport::default()
			}));
			assert_eq!(painter.abilities().qualities, ["low", "high"]);
			let mut run = request(ImageAction::Generate, ImageOutput::Image);
			run.format.quality = Some("high".to_owned());
			run.count = Some(2);
			let plan = ImagePlan::new(&run, &painter, None).unwrap();
			assert_eq!((plan.options.quality.as_deref(), plan.requests), (Some("high"), vec![2]));
			run.format.quality = Some("best".to_owned());
			assert!(matches!(ImagePlan::new(&run, &painter, None), Err(ImageRunError::Invalid)));
		}

		#[test]
		fn an_area_changes_nothing_around_it() {
			use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};
			let file = |width, height, colour: [u8; 4]| {
				let mut bytes = std::io::Cursor::new(Vec::new());
				DynamicImage::ImageRgba8(RgbaImage::from_pixel(width, height, Rgba(colour))).write_to(&mut bytes, ImageFormat::Png).unwrap();
				bytes.into_inner()
			};
			let area = ImageArea {
				x: 0.5,
				y: 0.0,
				width: 0.5,
				height: 0.5,
			};
			let pasted = area.paste(&file(200, 100, [10, 20, 30, 255]), &file(64, 64, [250, 0, 0, 255])).unwrap();
			let picture = image::load_from_memory(&pasted).unwrap().to_rgba8();
			assert_eq!(picture.dimensions(), (200, 100), "the answer takes the size of the original");
			for (x, y, pixel) in picture.enumerate_pixels() {
				if x < 100 || y >= 50 {
					assert_eq!(pixel.0, [10, 20, 30, 255], "{x},{y}");
				}
			}
			assert_eq!(picture.get_pixel(150, 20).0, [250, 0, 0, 255]);
			assert_eq!(picture.get_pixel(199, 0).0, [250, 0, 0, 255], "the picture's own border is not softened");

			let see_through = image::load_from_memory(&area.paste(&file(200, 100, [10, 20, 30, 255]), &file(200, 100, [0, 0, 0, 0])).unwrap()).unwrap().to_rgba8();
			assert_eq!(see_through.get_pixel(150, 20).0, [10, 20, 30, 255], "an empty answer leaves the picture whole");
		}

		#[test]
		fn answers_of_another_shape_are_noticed() {
			let photo = (1000, 667);
			for (answer, differs) in [((1000, 667), false), ((1536, 1024), false), ((1024, 1024), true), ((667, 1000), true)] {
				assert_eq!(shapes_differ(photo, answer), differs, "{answer:?}");
			}
		}

		#[test]
		fn a_model_without_masks_is_told_the_area() {
			let run = request(ImageAction::Area, ImageOutput::Image);
			let plan = ImagePlan::new(&run, &model(None), Some(ImageOutput::Image)).unwrap();
			assert!(!plan.mask && plan.area.is_some());
			assert!(plan.prompt.contains("from 50% to 100%") && plan.prompt.contains("from 0% to 50%") && plan.prompt.contains("a cat"), "{}", plan.prompt);
			let masked = ImagePlan::new(&run, &nano(), Some(ImageOutput::Image)).unwrap();
			assert_eq!((masked.prompt.as_str(), masked.mask), ("a cat", true));
			let blind = model(Some(ImageSupport {
				max_input_images: Some(1),
				mask: Some(ImageMask::Transparent),
				..ImageSupport::default()
			}));
			let plan = ImagePlan::new(&run, &blind, Some(ImageOutput::Image)).unwrap();
			assert!(!plan.mask && plan.prompt.contains("50%"), "a model that cannot see what the mask covers would lose it");
		}

		#[test]
		fn several_results_are_split_into_requests_the_model_takes() {
			let mut run = request(ImageAction::Generate, ImageOutput::Image);
			run.count = Some(4);
			assert_eq!(ImagePlan::new(&run, &nano(), None).map(|plan| plan.requests).unwrap_or_default(), [1, 1, 1, 1]);
			let three = model(Some(ImageSupport {
				max_images: Some(3),
				..ImageSupport::default()
			}));
			assert_eq!(ImagePlan::new(&run, &three, None).map(|plan| plan.requests).unwrap_or_default(), [3, 1]);
		}

		#[test]
		fn every_action_sends_what_it_stands_for() {
			let plan = |action, output, source| ImagePlan::new(&request(action, output), &nano(), source);
			let image = Some(ImageOutput::Image);

			let generated = plan(ImageAction::Generate, ImageOutput::Svg, None).unwrap();
			assert_eq!((generated.operation, generated.prompt.as_str(), generated.options.output_format.as_deref()), (ImageOperation::Generate, "a cat", Some("svg")));
			let area = plan(ImageAction::Area, ImageOutput::Image, image).unwrap();
			assert!(area.operation == ImageOperation::Edit && area.mask && area.area.is_some());
			let cut = plan(ImageAction::Transparent, ImageOutput::Image, image).unwrap();
			assert_eq!((cut.options.background.as_deref(), cut.options.output_format.as_deref()), (Some("transparent"), Some("png")));
			let large = plan(ImageAction::Upscale, ImageOutput::Image, image).unwrap();
			assert_eq!((large.operation, large.prompt.as_str(), large.options.resolution.as_deref()), (ImageOperation::Upscale, "", Some("4K")));
			assert!(!plan(ImageAction::Vectorize, ImageOutput::Svg, image).unwrap().prompt.is_empty());
		}

		#[test]
		fn requests_that_do_not_fit_are_refused() {
			let nano = nano();
			let image = Some(ImageOutput::Image);
			let refused = |change: fn(&mut StartImageRunRequest), action: ImageAction, source: Option<ImageOutput>| {
				let output = if action == ImageAction::Vectorize { ImageOutput::Svg } else { ImageOutput::Image };
				let mut request = request(action, output);
				change(&mut request);
				ImagePlan::new(&request, &nano, source).err()
			};
			let invalid = [
				refused(|run| run.prompt.clear(), ImageAction::Generate, None),
				refused(|run| run.prompt = "x".repeat(MAX_IMAGE_PROMPT_CHARS + 1), ImageAction::Generate, None),
				refused(|run| run.count = Some(5), ImageAction::Generate, None),
				refused(|run| run.count = Some(2), ImageAction::Change, image),
				refused(|run| run.format.aspect_ratio = Some("7:1".to_owned()), ImageAction::Generate, None),
				refused(|run| run.format.resolution = Some("9K".to_owned()), ImageAction::Generate, None),
				refused(|run| run.source_id = None, ImageAction::Change, None),
				refused(|run| run.area = None, ImageAction::Area, image),
				refused(|run| run.area = run.area.map(|area| ImageArea { width: 0.6, ..area }), ImageAction::Area, image),
				refused(|run| run.area = run.area.map(|area| ImageArea { x: f64::NAN, ..area }), ImageAction::Area, image),
				refused(|run| run.output = ImageOutput::Image, ImageAction::Vectorize, image),
				refused(|_| {}, ImageAction::Change, Some(ImageOutput::Svg)),
			];
			for (index, error) in invalid.into_iter().enumerate() {
				assert!(matches!(error, Some(ImageRunError::Invalid)), "case {index}: {error:?}");
			}
			let unavailable = [
				refused(|run| run.reference_ids = vec![Uuid::nil(); 4], ImageAction::Generate, None),
				refused(|run| run.reference_ids = vec![Uuid::nil(); 3], ImageAction::Change, image),
				ImagePlan::new(&request(ImageAction::Edit, ImageOutput::Svg), &nano, None).err(),
				ImagePlan::new(&request(ImageAction::Layers, ImageOutput::Image), &model(None), image).err(),
			];
			for (index, error) in unavailable.into_iter().enumerate() {
				assert!(matches!(error, Some(ImageRunError::ModelUnavailable)), "case {index}: {error:?}");
			}
		}

		#[test]
		fn masks_mark_the_selected_area() {
			let area = ImageArea {
				x: 0.5,
				y: 0.0,
				width: 0.5,
				height: 0.5,
			};
			let white = image::load_from_memory(&area.mask((4, 4)).unwrap().bytes).unwrap().to_luma8();
			let marked: Vec<(u32, u32)> = white.enumerate_pixels().filter(|(_, _, pixel)| pixel.0[0] == 255).map(|(x, y, _)| (x, y)).collect();
			assert_eq!(marked, [(2, 0), (3, 0), (2, 1), (3, 1)]);
		}
	}

	mod database {
		use super::*;
		use crate::config::Config;
		use crate::i18n::I18n;
		use crate::tests::gateway::support::{create_provider_model, create_team};
		use crate::tests::support::{TestResult, create_user, paged};
		use crate::types::files::IMAGE_RUN_SOURCE;
		use omniference::adapters::AdapterError;
		use serde_json::json;
		use sqlx::PgPool;
		use std::collections::BTreeMap;
		use uuid::Uuid;

		const SVG: &str = "<svg viewBox=\"0 0 8 8\"><path fill=\"#ff0000\"/></svg>";

		/// A finished run with one stored SVG result; returns the run and the result.
		async fn finished_run(pool: &PgPool, user_id: Uuid, model_id: Uuid) -> TestResult<(Uuid, Uuid)> {
			let file = store_image(pool, b"<svg/>", "image/svg+xml", Some(user_id), Some(IMAGE_RUN_SOURCE)).await?;
			let run: Uuid = sqlx::query_scalar(
				"INSERT INTO image_runs (user_id, model_id, action, prompt, output, status) VALUES ($1, $2, 'generate', 'a fox', 'svg', 'done') RETURNING id",
			)
			.bind(user_id)
			.bind(model_id)
			.fetch_one(pool)
			.await?;
			let result: Uuid = sqlx::query_scalar("INSERT INTO image_results (run_id, position, file_id, kind, width, height) VALUES ($1, 0, $2, 'svg', 8, 8) RETURNING id")
				.bind(run)
				.bind(file.id)
				.fetch_one(pool)
				.await?;
			sqlx::query("INSERT INTO usage_events (user_id, model_id, request_type, cost_total, image_run_id) VALUES ($1, $2, 'image', 0.08, $3)")
				.bind(user_id)
				.bind(model_id)
				.bind(run)
				.execute(pool)
				.await?;
			Ok((run, result))
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn changes_add_versions_and_deleting_the_run_removes_them_all(pool: PgPool) -> TestResult {
			Config::init(&pool).await?;
			let user = create_user(&pool).await?;
			let stranger = create_user(&pool).await?;
			let (_, model) = create_provider_model(&pool, "Vector", "vector/v1").await?;
			let (run, original) = finished_run(&pool, user, model).await?;

			let first = ImageRun::save_svg(&pool, &user, &original, SVG).await?;
			let second = ImageRun::save_svg(&pool, &user, &first.result.as_ref().ok_or("no result")?.id, SVG).await?;
			assert!(matches!(ImageRun::save_svg(&pool, &user, &original, "<svg>").await, Err(ImageRunError::InvalidSvg)));
			assert!(matches!(ImageRun::save_svg(&pool, &stranger, &original, SVG).await, Err(ImageRunError::NotFound)));

			let last = second.result.ok_or("no result")?.id;
			let versions = ImageRun::versions(&pool, &user, &last).await?;
			assert_eq!(versions.iter().map(|version| version.run.action).collect::<Vec<_>>(), [ImageAction::Generate, ImageAction::Edit, ImageAction::Edit]);
			assert_eq!(versions.last().and_then(|version| version.result.as_ref()).map(|result| result.id), Some(last));

			let page = ImageRun::list(&pool, &user, &paged(1, 20), &ImageCursor::default()).await?;
			assert_eq!(page.items.len(), 1, "versions are not runs of their own in the history");
			assert_eq!((page.items[0].cost, page.items[0].results[0].version_count), (Some(0.08), 3));
			assert!(ImageRun::list(&pool, &stranger, &paged(1, 20), &ImageCursor::default()).await?.items.is_empty());
			assert!(matches!(ImageRun::versions(&pool, &stranger, &last).await, Err(ImageRunError::NotFound)));
			assert!(matches!(ImageRun::delete(&pool, &stranger, &run).await, Err(ImageRunError::NotFound)));

			ImageRun::delete(&pool, &user, &run).await?;
			let left: i64 = sqlx::query_scalar("SELECT (SELECT COUNT(*) FROM image_runs) + (SELECT COUNT(*) FROM image_results) + (SELECT COUNT(*) FROM files)")
				.fetch_one(&pool)
				.await?;
			assert_eq!(left, 0);
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn history_continues_after_a_deleted_cursor_with_matching_timestamps(pool: PgPool) -> TestResult {
			let user = create_user(&pool).await?;
			sqlx::query("INSERT INTO image_runs (user_id, action, prompt, output) SELECT $1, 'generate', 'cat', 'image' FROM generate_series(1, 60)")
				.bind(user).execute(&pool).await?;
			let all = ImageRun::list(&pool, &user, &paged(1, 60), &ImageCursor::default()).await?;
			let last = &all.items[39];
			let cursor = ImageCursor { before: Some(last.created_at), before_id: Some(last.id) };
			ImageRun::delete(&pool, &user, &all.items[24].id).await?;
			ImageRun::delete(&pool, &user, &last.id).await?;
			let next = ImageRun::list(&pool, &user, &paged(1, 20), &cursor).await?;
			assert!(!next.has_more);
			assert_eq!(next.items.len(), 20);
			assert_eq!(next.items[0].id, all.items[40].id);
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn a_chat_keeps_its_picture_after_the_run_is_deleted(pool: PgPool) -> TestResult {
			let user = create_user(&pool).await?;
			let (_, model) = create_provider_model(&pool, "Vector", "vector/v1").await?;
			let (run, original) = finished_run(&pool, user, model).await?;
			let file: Uuid = sqlx::query_scalar("SELECT file_id FROM image_results WHERE id = $1")
				.bind(original)
				.fetch_one(&pool)
				.await?;
			let chat: Uuid = sqlx::query_scalar("INSERT INTO chats (user_id) VALUES ($1) RETURNING id")
				.bind(user)
				.fetch_one(&pool)
				.await?;
			sqlx::query("INSERT INTO messages (chat_id, role, content, content_parts) VALUES ($1, 'user', '', $2)")
				.bind(chat)
				.bind(json!([{"type":"image","image_id":file}]))
				.execute(&pool)
				.await?;
			ImageRun::delete(&pool, &user, &run).await?;
			assert!(get_image_for_user(&pool, file, user).await?.is_some());
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn only_manual_versions_count_as_uploads(pool: PgPool) -> TestResult {
			use crate::types::files::{FileError, IMAGE_UPLOAD_SOURCE};
			Config::init(&pool).await?;
			let user = create_user(&pool).await?;
			let (_, model) = create_provider_model(&pool, "Vector", "vector/v1").await?;
			let (_, original) = finished_run(&pool, user, model).await?;
			sqlx::query("INSERT INTO files (user_id, kind, mime_type, size_bytes, source, data) SELECT $1, 'image', 'image/png', 1, $2, 'x' FROM generate_series(1,59)")
				.bind(user)
				.bind(IMAGE_UPLOAD_SOURCE)
				.execute(&pool)
				.await?;
			ImageRun::save_svg(&pool, &user, &original, SVG).await?;
			assert!(matches!(
				ImageRun::save_svg(&pool, &user, &original, SVG).await,
				Err(ImageRunError::File(FileError::RateLimited))
			));
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn a_change_that_is_being_stored_leaves_no_file_behind_a_deleted_run(pool: PgPool) -> TestResult {
			let user = create_user(&pool).await?;
			let (_, model) = create_provider_model(&pool, "Vector", "vector/v1").await?;
			let (run, original) = finished_run(&pool, user, model).await?;
			let change: Uuid = sqlx::query_scalar(
				"INSERT INTO image_runs (user_id, root_id, model_id, action, prompt, output) VALUES ($1, $2, $3, 'change', 'red', 'svg') RETURNING id",
			)
			.bind(user)
			.bind(original)
			.bind(model)
			.fetch_one(&pool)
			.await?;
			let mut storing = pool.begin().await?;
			sqlx::query("SELECT id FROM image_runs WHERE id = $1 FOR UPDATE")
				.bind(change)
				.execute(&mut *storing)
				.await?;
			let deleting = ImageRun::delete(&pool, &user, &run);
			let finish = async {
				let mut waits = false;
				for _ in 0..250 {
					waits = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock')")
						.fetch_one(&pool)
						.await?;
					if waits {
						break;
					}
					tokio::time::sleep(std::time::Duration::from_millis(20)).await;
				}
				assert!(waits, "deleting waits for the change");
				let file = store_image_in(&mut storing, b"<svg/>", "image/svg+xml", Some(user), Some(IMAGE_RUN_SOURCE))
					.await
					.map_err(|error| crate::types::files::FileError::Storage(error.to_string()))?;
				sqlx::query("INSERT INTO image_results (run_id, position, file_id, kind, width, height) VALUES ($1, 0, $2, 'svg', 8, 8)")
					.bind(change)
					.bind(file.id)
					.execute(&mut *storing)
					.await?;
				storing.commit().await?;
				Ok::<(), ImageRunError>(())
			};
			let (deleted, finished) = tokio::join!(deleting, finish);
			deleted?;
			finished?;
			let left: i64 = sqlx::query_scalar("SELECT (SELECT COUNT(*) FROM image_runs) + (SELECT COUNT(*) FROM files)")
				.fetch_one(&pool)
				.await?;
			assert_eq!(left, 0);
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn deleting_a_split_version_keeps_the_picture_it_shares(pool: PgPool) -> TestResult {
			let user = create_user(&pool).await?;
			let (_, model) = create_provider_model(&pool, "Vector", "vector/v1").await?;
			let (_, original) = finished_run(&pool, user, model).await?;
			let layer = store_image(&pool, b"layer", "image/png", Some(user), Some(IMAGE_RUN_SOURCE)).await?;
			let split: Uuid = sqlx::query_scalar(
				"INSERT INTO image_runs (user_id, root_id, model_id, action, prompt, output, status) VALUES ($1, $2, $3, 'layers', '', 'image', 'done') RETURNING id",
			)
			.bind(user)
			.bind(original)
			.bind(model)
			.fetch_one(&pool)
			.await?;
			sqlx::query("INSERT INTO image_results (run_id, position, file_id, kind, width, height, layer_ids) SELECT $1, 0, file_id, 'image', 8, 8, ARRAY[$3] FROM image_results WHERE id = $2")
				.bind(split)
				.bind(original)
				.bind(layer.id)
				.execute(&pool)
				.await?;

			ImageRun::delete(&pool, &user, &split).await?;
			assert_eq!(ImageRun::versions(&pool, &user, &original).await?.len(), 1);
			let left: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM files").fetch_all(&pool).await?;
			assert!(left.len() == 1 && !left.contains(&layer.id), "only the layers go");
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn the_cleanup_keeps_files_of_runs_and_their_layers(pool: PgPool) -> TestResult {
			let user = create_user(&pool).await?;
			let (_, model) = create_provider_model(&pool, "Vector", "vector/v1").await?;
			let (_, result) = finished_run(&pool, user, model).await?;
			let layer = store_image(&pool, b"layer", "image/png", Some(user), Some(IMAGE_RUN_SOURCE)).await?;
			let orphan = store_image(&pool, b"orphan", "image/png", None, Some(IMAGE_RUN_SOURCE)).await?;
			sqlx::query("UPDATE image_results SET layer_ids = ARRAY[$1] WHERE id = $2").bind(layer.id).bind(result).execute(&pool).await?;
			sqlx::query("UPDATE files SET created_at = NOW() - INTERVAL '2 days'").execute(&pool).await?;

			delete_unreferenced_images(&pool).await?;
			let left: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM files").fetch_all(&pool).await?;
			assert!(left.len() == 2 && left.contains(&layer.id) && !left.contains(&orphan.id));
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn runs_a_restart_interrupted_are_closed(pool: PgPool) -> TestResult {
			let user = create_user(&pool).await?;
			let (_, model) = create_provider_model(&pool, "Vector", "vector/v1").await?;
			let (run, _) = finished_run(&pool, user, model).await?;
			sqlx::query("UPDATE image_runs SET status = 'running'").execute(&pool).await?;
			ImageRun::fail_interrupted(&pool, "restarted").await;
			let run = ImageRun::find(&pool, &user, &run).await?;
			assert_eq!((run.status, run.error.as_deref()), (ImageRunStatus::Failed, Some("restarted")));
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn models_are_listed_by_what_they_can_do_with_their_usual_cost(pool: PgPool) -> TestResult {
			let user = create_user(&pool).await?;
			let stranger = create_user(&pool).await?;
			create_team(&pool, user, "Artists", true).await?;
			let (provider, vector) = create_provider_model(&pool, "Studio", "studio/vector").await?;
			sqlx::query("UPDATE models SET output_modalities = '[\"IMAGE\"]', image_support = $1 WHERE id = $2")
				.bind(json!({"output_formats": ["svg"], "max_input_images": 1}))
				.bind(vector)
				.execute(&pool)
				.await?;
			sqlx::query("INSERT INTO models (provider_id, model_id, display_name, is_enabled, output_modalities) VALUES ($1, 'studio/paint', 'Paint', true, '[\"IMAGE\"]'), ($1, 'studio/chat', 'Chat', true, '[\"TEXT\"]'), ($1, 'studio/other', 'Unserved', true, '[\"IMAGE\"]')")
				.bind(provider)
				.execute(&pool)
				.await?;
			sqlx::query("INSERT INTO model_configs (model_id, stable_key, name, output_modalities) SELECT id, model_id, 'Paint', '[\"IMAGE\"]' FROM models WHERE model_id = 'studio/paint'")
				.execute(&pool)
				.await?;
			finished_run(&pool, user, vector).await?;

			let all = ImageModel::list(&pool, &user).await?;
			let listed: Vec<(&str, bool)> = all.iter().map(|model| (model.model.model_id.as_str(), model.image.writes_code)).collect();
			assert_eq!(listed, [("studio/chat", true), ("studio/paint", false), ("studio/vector", false)], "chat models write SVGs");
			assert_eq!(all[0].image.outputs, [ImageOutput::Svg]);
			assert!(all[1].image.actions.contains(&ImageAction::Change));
			assert_eq!(all[2].image.usual_costs, BTreeMap::from([(ImageAction::Generate, 0.08)]));
			assert!(ImageModel::list(&pool, &stranger).await?.is_empty(), "no team, no models");
			sqlx::query("UPDATE providers SET kind = 'OPENROUTER' WHERE id = $1").bind(provider).execute(&pool).await?;
			let routed = ImageModel::list(&pool, &user).await?;
			assert_eq!(routed.len(), 2, "OpenRouter lists the options of every model its image route serves");
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn access_is_for_everyone_or_the_chosen_teams_and_users(pool: PgPool) -> TestResult {
			let member = create_user(&pool).await?;
			let named = create_user(&pool).await?;
			let stranger = create_user(&pool).await?;
			let team = create_team(&pool, member, "Artists", true).await?;
			assert!(ImagesPageAccess::default().includes(&pool, &stranger).await?);
			let chosen = ImagesPageAccess {
				everyone: false,
				team_ids: vec![team],
				user_ids: vec![named],
			};
			assert!(chosen.includes(&pool, &member).await? && chosen.includes(&pool, &named).await? && !chosen.includes(&pool, &stranger).await?);
			assert_eq!(chosen.assignments(&pool).await?.targets.len(), 2);

			Config::init(&pool).await?;
			let config = Config::get();
			let unknown = ImagesPageAccess {
				user_ids: vec![Uuid::new_v4()],
				..chosen.clone()
			};
			assert!(matches!(config.replace_image_access(&pool, &member, &unknown).await, Err(None)));
			config.replace_image_access(&pool, &member, &chosen).await.map_err(|error| error.map_or_else(|| "a target is missing".to_owned(), |error| error.to_string()))?;
			config.replace_image_access(&pool, &member, &ImagesPageAccess::default()).await.map_err(|error| error.map_or_else(|| "a target is missing".to_owned(), |error| error.to_string()))?;
			let audited: serde_json::Value = sqlx::query_scalar("SELECT metadata FROM audit_logs WHERE event = 'config_updated' ORDER BY xmin::text::bigint DESC LIMIT 1").fetch_one(&pool).await?;
			assert_eq!((&audited["before"]["user_ids"][0], &audited["after"]["everyone"]), (&json!(named), &json!(true)));
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn an_allowlist_narrows_image_requests_to_its_providers(pool: PgPool) -> TestResult {
			use crate::types::providers::ProviderKind;
			Config::init(&pool).await?;
			I18n::init(&pool).await;
			let user = create_user(&pool).await?;
			let team = create_team(&pool, user, "Artists", true).await?;
			let metadata = BTreeMap::from([("oxide_user_id".to_string(), user.to_string())]);
			let fields = |fields: serde_json::Value| fields.as_object().cloned().unwrap_or_default();
			assert!(matches!(image_routing_field(&pool, &ProviderKind::Openrouter, &metadata, &fields(json!({}))).await, Ok(None)));

			sqlx::query("UPDATE teams SET allowed_upstream_providers = $1 WHERE id = $2")
				.bind(json!({"OPENROUTER": ["recraft"], "CORTECS": ["scaleway"]}))
				.bind(team)
				.execute(&pool)
				.await?;
			let allowed = [
				(ProviderKind::Openrouter, json!({}), ("provider", json!({"only": ["recraft"]}))),
				(
					ProviderKind::Openrouter,
					json!({"provider": "{\"data_collection\": \"deny\", \"ONLY\": [\"evil\"]}"}),
					("provider", json!({"data_collection": "deny", "only": ["recraft"]})),
				),
				(ProviderKind::Cortecs, json!({}), ("allowed_providers", json!(["scaleway"]))),
				(ProviderKind::Cortecs, json!({"allowed_providers": "scaleway"}), ("allowed_providers", json!(["scaleway"]))),
			];
			for (kind, sent, expected) in allowed {
				let field = image_routing_field(&pool, &kind, &metadata, &fields(sent)).await.map_err(|error| error.to_string())?;
				assert_eq!(field, Some(expected));
			}
			for (kind, sent) in [
				(ProviderKind::Openrouter, json!({"provider": {"only": ["google-vertex"]}})),
				(ProviderKind::Cortecs, json!({"allowed_providers": ["scaleway", "google"]})),
			] {
				let refused = image_routing_field(&pool, &kind, &metadata, &fields(sent)).await;
				assert!(matches!(refused, Err(AdapterError::Forbidden { ref code, .. }) if code == "provider_not_allowed"), "{refused:?}");
			}
			assert!(matches!(image_routing_field(&pool, &ProviderKind::Google, &metadata, &fields(json!({}))).await, Ok(None)));
			Ok(())
		}
	}
}
