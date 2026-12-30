// Official PP-OCR models (Apache-2.0), pinned to a commit and checked by SHA-256.
// name: [commit, onnx size, onnx sha256, yml size, yml sha256]
const modelFiles = {
  "PP-OCRv5_mobile_det": ["e6f4fa85f00e168c862bc462aebca69eef9b3d3d", 4826518, "a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d"],
  "PP-OCRv6_small_rec": ["b8f84f0b80c529de40b4fbb3544b84fa7233a513", 21159378, "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634", 150579, "ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1"],
  "korean_PP-OCRv5_mobile_rec": ["5c6f574b8e2230adf4287b33e736d71b9fabd28e", 13418787, "92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08", 96039, "f757fa1c40e99edcf27e9cce879b93eb2a51fa46f5ef39095689b8c37dd75998"],
  "latin_PP-OCRv5_mobile_rec": ["89d3a50e2c27e2e7cceeab0e944c25c807d5db4f", 8042023, "7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498", 6817, "0bbe984570f597af3638e50bdf2e8276f3ab26a61966096538b3b0d1849f5c84"],
  "eslav_PP-OCRv5_mobile_rec": ["9a32171fc5718746875e1a261818884517975013", 7887627, "b3018ef2b09a0250b6e0c8e871c927098363e5fd4df890cc68e8358eb0aaf1bd", 4538, "025039bac23eb4a308efcefa4d58eab3af440767815c6ba6938468bf6353ee5a"],
  "cyrillic_PP-OCRv5_mobile_rec": ["2cef88145434beb8afa9dd82d77d799eb1ad7b29", 8048799, "5371ee1ddaa7983cc62d0818d99e982b6804638c85e4f960d59a574094e172e5", 6991, "5c76cc91fa98410178a09f498db10050d0ec1634a660053d3005ab7be581f501"],
  "devanagari_PP-OCRv5_mobile_rec": ["251aec19e36739540d35e2cc943f6aa7503b98e5", 7912311, "cb789212ce96c69d3e74728ae4309d179281d68cb3945d0616b67cafab41c986", 5027, "9bd172dd26440c8ce94d1cde5d5baea6aefdc7cf3c5c8492e0beedef656d4e54"],
  "el_PP-OCRv5_mobile_rec": ["8152b89d2ee0e1d4c92decab75fe75e5e3d836b6", 7808735, "2acf17fcaea2bc81b878e311e6263b8885f48bb03796f75f9f30ed3242bbaa6d", 3317, "17d85b2fe2d2f24cd4ab07bcbc33e0c126859b956ced36e281dc65e2d0c1f0bf"],
  "th_PP-OCRv5_mobile_rec": ["1d4adbbafb1034a2fd6618498575b81ea7b69f69", 7891015, "27618be66018f8598ac0a526a593f9f1cebf794e7eded93428e8fb016e537f5f", 4667, "f6ba7fefc38ca1ff398ddafa75d67d16e0b3757c4e6c833adffee98a981766c9"],
  "ta_PP-OCRv5_mobile_rec": ["0db89798af0d5218fad9ea7ace0557526e9077f1", 7885691, "c6d2b682d2a0ea4cb1fccdba295976f93fd439964d16cdc666cadef531accbee", 4579, "88a28f5a1bb30cabe38a0985cb5e6619fa4f0c7c78e57a08274674228c5219a6"],
  "te_PP-OCRv5_mobile_rec": ["f1197c83430241c58c64b0952b3a80366d04eeba", 7898759, "8238bfc46d4cffe720ed6706e3842802467343497428693ff2bfb4e6b3caa36b", 4795, "acebbe53f1831bf28ddfed75aedf58225d7aa5d09100c1d5a9140a2a53b137ce"],
};

// the v6 detectors join the columns of a small speech balloon
export const detModel = "PP-OCRv5_mobile_det";

// ocrLang (tesseract codes) by recognition model. Left out, so tesseract does
// them: letters missing in the dictionary (vie), worse in tests (ara fas urd isl)
const recLangs = {
  "PP-OCRv6_small_rec":
    "chi_sim chi_sim_vert chi_tra chi_tra_vert jpn jpn_vert eng",
  "korean_PP-OCRv5_mobile_rec": "kor kor_vert",
  "latin_PP-OCRv5_mobile_rec":
    "afr bos cat ces cym dan deu est eus fil fin fra gle glg hrv hun ind ita kmr lat lav lit ltz mlt mri msa nld nor pol por ron slk slv spa sqi swa swe tur uzb",
  "eslav_PP-OCRv5_mobile_rec": "bel rus ukr",
  "cyrillic_PP-OCRv5_mobile_rec": "bul kaz mkd mon srp tgk",
  "devanagari_PP-OCRv5_mobile_rec": "hin mar nep",
  "el_PP-OCRv5_mobile_rec": "ell",
  "th_PP-OCRv5_mobile_rec": "tha",
  "ta_PP-OCRv5_mobile_rec": "tam",
  "te_PP-OCRv5_mobile_rec": "tel",
};

export function getRecModel(lang) {
  return Object.keys(recLangs).find((name) =>
    recLangs[name].split(" ").includes(lang)
  );
}

// det needs only the onnx file, rec also the yml with its character dictionary
export function getModelFiles(name) {
  const [commit, onnxSize, onnxHash, ymlSize, ymlHash] = modelFiles[name];
  const base = `https://huggingface.co/PaddlePaddle/${name}_onnx/resolve/${commit}/`;
  const files = [{ url: base + "inference.onnx", size: onnxSize, hash: onnxHash }];
  if (ymlHash) {
    files.push({ url: base + "inference.yml", size: ymlSize, hash: ymlHash });
  }
  return files;
}

// character_dict is the last list of inference.yml, one character per line
export function parseCharDict(yml) {
  const chars = yml
    .slice(yml.indexOf("character_dict:"))
    .split("\n")
    .filter((line) => line.startsWith("  - "))
    .map((line) => line.slice(4))
    .map((char) =>
      /^'.+'$/.test(char) ? char.slice(1, -1).replace(/''/g, "'") : char
    );
  return [...chars, " "];
}
