import type { NodeType } from '@datamarten/core'

function mediaOutput() {
  return {
    fields: [
      {
        name: 'ok',
        valueType: 'boolean' as const,
        title: '是否成功',
        description: '命令退出码为 0 时为 true。',
      },
      {
        name: 'exitCode',
        valueType: 'integer' as const,
        title: '退出码',
        description: 'ffmpeg 命令退出码。',
      },
      {
        name: 'outputFile',
        valueType: 'string' as const,
        title: '输出文件',
        description:
          '实际生成或保存的输出文件完整路径（保存目录 + 文件名）；输入留空自动生成时也会在这里返回。原始命令未指定输出文件时可能为空。',
      },
      {
        name: 'stderr',
        valueType: 'string' as const,
        title: '错误输出',
        description: 'ffmpeg 标准错误输出（最多保留约 1MB）；成功时通常为空。',
      },
      {
        name: 'durationMs',
        valueType: 'integer' as const,
        title: '耗时（毫秒）',
        description: '执行 ffmpeg 所花费的时间。',
      },
    ],
  }
}

function ffmpegOutputDirField() {
  return {
    name: 'path',
    valueType: 'string' as const,
    title: '保存目录',
    description:
      '输出目录完整路径；留空时保存到系统下载目录；目录不存在时自动创建；支持引用前序节点输出。',
  }
}

function ffmpegOutputNameField(description: string) {
  return {
    name: 'filename',
    valueType: 'string' as const,
    title: '文件名',
    description,
  }
}

export function mediaNodes(): NodeType[] {
  return [
    {
    typeKey: 'ffmpeg.transcode',
    title: 'FFmpeg 转码',
    description: '使用 FFmpeg 把音视频文件转码为另一种容器/编码。',
    version: 2,
    category: 'media',
    tags: ['ffmpeg', 'video', 'transcode'],
    input: {
    fields: [
    {
    name: 'inputFile',
    valueType: 'string',
    required: true,
    title: '输入文件路径',
    description:
    '要处理的本地音视频文件完整路径，支持 ffmpeg 支持的常见格式；支持引用前序节点输出。',
    },
    ffmpegOutputDirField(),
    ffmpegOutputNameField(
    '输出文件名，可省略扩展名；留空时沿用输入文件名（扩展名改为 .mp4），无法获取时使用随机 GUID；扩展名按视频容器校正，未指定或无法识别时使用 .mp4；支持引用前序节点输出。',
    ),
    {
    name: 'videoCodec',
    valueType: 'string',
    defaultValue: 'auto',
    editor: 'select',
    options: [
    'auto',
    'copy',
    'libx264',
    'libx265',
    'libvpx-vp9',
    'mpeg4',
    'h264_nvenc',
    'hevc_nvenc',
    ],
    title: '视频编码器',
    description:
    '视频编码方案：auto 由 FFmpeg 自动选择；copy 不重新编码直接复制视频流；也可选择 H.264/H.265/VP9/MPEG-4 或 NVIDIA 硬件编码。',
    },
    {
    name: 'audioCodec',
    valueType: 'string',
    defaultValue: 'auto',
    editor: 'select',
    options: [
    'auto',
    'copy',
    'aac',
    'libmp3lame',
    'libopus',
    'ac3',
    'pcm_s16le',
    ],
    title: '音频编码器',
    description:
    '音频编码方案：auto 由 FFmpeg 自动选择；copy 不重新编码直接复制音频流；也可选择 AAC/MP3/Opus/AC-3/PCM。',
    },
    {
    name: 'bitrate',
    valueType: 'string',
    defaultValue: 'auto',
    editor: 'select',
    options: ['auto', '500k', '1M', '2M', '4M', '8M', '10M'],
    title: '视频码率',
    description: '视频目标码率：auto 使用 FFmpeg 默认码率；可选择常用码率。',
    },
    {
    name: 'overwrite',
    valueType: 'boolean',
    defaultValue: true,
    title: '覆盖已有文件',
    description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    defaultValue: 300000,
    title: '超时（毫秒）',
    description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
    },
    ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse:
    '需要改变音视频文件容器或编码格式（例如 mov 转 mp4、调整视频编码器或码率）时。',
    whenNotToUse:
    '需要裁剪片段请使用裁剪音视频节点；只需要提取音频轨请使用提取音频节点；需要转 GIF 请使用视频转 GIF 节点。',
    examples: [
    {
    title: '转 mp4',
    input: {
    inputFile: 'in.mov',
    path: 'downloads',
    filename: 'out',
    videoCodec: 'libx264',
    },
    },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: false,
    retryable: true,
    },
    {
    typeKey: 'ffmpeg.trim',
    title: 'FFmpeg 裁剪音视频',
    description: '按起始时间和时长裁剪。',
    version: 2,
    category: 'media',
    tags: ['ffmpeg', 'video', 'trim'],
    input: {
    fields: [
    {
    name: 'inputFile',
    valueType: 'string',
    required: true,
    title: '输入文件路径',
    description:
    '要处理的本地音视频文件完整路径，支持 ffmpeg 支持的常见格式；支持引用前序节点输出。',
    },
    ffmpegOutputDirField(),
    ffmpegOutputNameField(
    '输出文件名，可省略扩展名；留空时从输入文件名获取，无法获取时使用随机 GUID；未指定扩展名时沿用输入文件扩展名，无法识别时使用 .mp4；支持引用前序节点输出。',
    ),
    {
    name: 'start',
    valueType: 'string',
    defaultValue: '0',
    title: '开始时间',
    description: '裁剪起始时间，格式如 00:00:10 或 10（秒），默认 0。',
    },
    {
    name: 'duration',
    valueType: 'string',
    title: '持续时长',
    description: '从开始时间截取的时长，格式如 00:00:30 或 30（秒）；留空表示截取到结尾。',
    },
    {
    name: 'overwrite',
    valueType: 'boolean',
    defaultValue: true,
    title: '覆盖已有文件',
    description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    defaultValue: 300000,
    title: '超时（毫秒）',
    description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
    },
    ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse: '需要按开始时间和持续时长截取一段音视频时（不重新编码，使用复制流）。',
    whenNotToUse:
    '需要改变编码或容器格式请使用视频转码节点；需要转 GIF 请使用视频转 GIF 节点。',
    examples: [
    {
    title: '截取前 30 秒',
    input: { inputFile: 'in.mp4', filename: 'clip.mp4', duration: '30' },
    },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: false,
    retryable: true,
    },
    {
    typeKey: 'ffmpeg.extract_audio',
    title: 'FFmpeg 提取音频',
    description: '从视频中提取音频轨。',
    version: 2,
    category: 'media',
    tags: ['ffmpeg', 'audio', 'extract'],
    input: {
    fields: [
    {
    name: 'inputFile',
    valueType: 'string',
    required: true,
    title: '输入文件路径',
    description:
    '要处理的本地音视频文件完整路径，支持 ffmpeg 支持的常见格式；支持引用前序节点输出。',
    },
    ffmpegOutputDirField(),
    ffmpegOutputNameField(
    '输出文件名，可省略扩展名；留空时从输入文件名获取并替换为音频扩展名，无法获取时使用随机 GUID；非 copy 格式时扩展名按音频格式自动校正（如 .mp3）；支持引用前序节点输出。',
    ),
    {
    name: 'format',
    valueType: 'string',
    defaultValue: 'mp3',
    editor: 'select',
    options: ['mp3', 'wav', 'aac', 'm4a', 'copy'],
    title: '音频格式',
    description:
    '音频输出格式：mp3、wav、aac、m4a；选择 copy 时保留原始音频编码直接复制。',
    },
    {
    name: 'bitrate',
    valueType: 'string',
    defaultValue: '192k',
    editor: 'select',
    options: ['64k', '96k', '128k', '192k', '256k', '320k'],
    title: '音频码率',
    description: '音频目标码率；format 选择 copy 时忽略此参数。',
    },
    {
    name: 'overwrite',
    valueType: 'boolean',
    defaultValue: true,
    title: '覆盖已有文件',
    description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    defaultValue: 300000,
    title: '超时（毫秒）',
    description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
    },
    ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse: '需要从视频文件中提取音频轨并导出为 mp3、wav、aac 或 m4a 时。',
    whenNotToUse: '需要同时转换视频容器或编码请使用视频转码节点。',
    examples: [
    {
    title: '导出 mp3',
    input: { inputFile: 'in.mp4', filename: 'out' },
    },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: false,
    retryable: true,
    },
    {
    typeKey: 'ffmpeg.gif',
    title: 'FFmpeg 视频转 GIF',
    description: '按时间、帧率和宽度生成 GIF。',
    version: 2,
    category: 'media',
    tags: ['ffmpeg', 'gif'],
    input: {
    fields: [
    {
    name: 'inputFile',
    valueType: 'string',
    required: true,
    title: '输入文件路径',
    description:
    '要处理的本地音视频文件完整路径，支持 ffmpeg 支持的常见格式；支持引用前序节点输出。',
    },
    ffmpegOutputDirField(),
    ffmpegOutputNameField(
    '输出文件名，可省略扩展名；留空时从输入文件名获取并替换为 .gif，无法获取时使用随机 GUID；扩展名始终自动校正为 .gif；支持引用前序节点输出。',
    ),
    {
    name: 'start',
    valueType: 'string',
    defaultValue: '0',
    title: '开始时间',
    description: 'GIF 截取起始时间，格式如 00:00:02 或 2（秒），默认 0。',
    },
    {
    name: 'duration',
    valueType: 'string',
    title: '持续时长',
    description: '从开始时间截取的时长，格式如 5 或 00:00:05；留空表示直到结尾。',
    },
    {
    name: 'fps',
    valueType: 'integer',
    defaultValue: 10,
    title: '帧率（FPS）',
    description: 'GIF 每秒帧数，范围 1-60，默认 10。',
    },
    {
    name: 'width',
    valueType: 'integer',
    defaultValue: 480,
    title: '输出宽度（像素）',
    description: 'GIF 宽度（像素），高度按比例缩放，范围 16-4096，默认 480。',
    },
    {
    name: 'overwrite',
    valueType: 'boolean',
    defaultValue: true,
    title: '覆盖已有文件',
    description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    defaultValue: 300000,
    title: '超时（毫秒）',
    description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
    },
    ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse: '需要从短视频中截取片段并生成 GIF 动图时。',
    whenNotToUse: '需要输出普通视频文件请使用视频转码节点。',
    examples: [
    {
    title: '生成 GIF',
    input: {
    inputFile: 'in.mp4',
    filename: 'out',
    duration: '5',
    },
    },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: false,
    retryable: true,
    },
    {
    typeKey: 'ffmpeg.download',
    title: 'FFmpeg 下载音视频',
    description: '通过 ffmpeg 拉取网络音视频流并保存。',
    version: 2,
    category: 'media',
    tags: ['ffmpeg', 'download'],
    input: {
    fields: [
    {
    name: 'url',
    valueType: 'string',
    required: true,
    title: '音视频地址',
    description:
    '要通过 ffmpeg 下载或拉取的音视频地址（如 http/https/rtmp 直链）；支持引用前序节点输出。',
    },
    ffmpegOutputDirField(),
    ffmpegOutputNameField(
    '输出文件名，可省略扩展名；留空时优先从来源 URL、重定向地址或 Content-Disposition 获取，获取失败时使用随机 GUID；扩展名未指定或无法识别时从来源 URL/Content-Type 推断，推断失败时使用 .mp4；支持引用前序节点输出。',
    ),
    {
    name: 'overwrite',
    valueType: 'boolean',
    defaultValue: true,
    title: '覆盖已有文件',
    description: '开启时允许覆盖同名输出文件；关闭时不覆盖已存在的文件。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    defaultValue: 300000,
    title: '超时（毫秒）',
    description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
    },
    ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse: '需要通过 ffmpeg 下载音视频直链或网络流并保存到本地时。',
    whenNotToUse:
    '普通 HTTP JSON/文本接口请求请使用 HTTP 请求或 Curl 请求节点；本地文件转码请使用视频转码节点。',
    examples: [
    {
    title: '下载 mp4',
    input: {
    url: 'https://example.com/video.mp4',
    filename: 'video',
    },
    },
    ],
    sideEffects: ['network', 'filesystem', 'process'],
    idempotent: false,
    retryable: true,
    },
    {
    typeKey: 'ffmpeg.run_raw',
    title: 'FFmpeg 原始命令',
    description: '直接传递参数数组给 ffmpeg，用于预置动词未覆盖的场景。',
    version: 1,
    category: 'media',
    tags: ['ffmpeg', 'raw'],
    input: {
    fields: [
    {
    name: 'args',
    valueType: 'array',
    required: true,
    title: 'ffmpeg 参数列表',
    description:
    '完整 ffmpeg 参数数组，不经过 shell；例如 ["-i","input.mp4","output.mp4"]；每项为字符串，支持引用前序节点输出。',
    },
    {
    name: 'timeoutMs',
    valueType: 'integer',
    defaultValue: 300000,
    title: '超时（毫秒）',
    description: 'ffmpeg 最长运行时间，默认 300000 毫秒。',
    },
    ],
    },
    output: mediaOutput(),
    properties: { fields: [] },
    whenToUse:
    '预置 ffmpeg 动词无法覆盖、需要直接控制完整参数数组时；参数确定且不需要 shell 解析。',
    whenNotToUse:
    '转码、裁剪、提取音频、视频转 GIF 或下载音视频请优先使用对应的预置节点，AI 和配置更可靠。',
    examples: [
    {
    title: '查看版本',
    input: { args: ['-version'] },
    },
    ],
    sideEffects: ['filesystem', 'process'],
    idempotent: false,
    retryable: false,
    },
  ]
}
