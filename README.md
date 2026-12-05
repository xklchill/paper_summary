# 本地论文库

本地优先的论文阅读与笔记网页。分类、论文文字与 PDF 保存在项目目录下的 `data/` 文件夹中。支持在 PDF 中划选文字做高亮摘录，并在侧栏补充短注、定位回原文。顶栏可全局搜索标题、一句话总结、笔记与摘录。已读时可写一句话总结，方便日后快速回顾。

## 数据位置

```
data/
  categories.json
  papers.json
  meta.json
  attachments/
    {id}.json
    {id}.pdf
```

通过 `npm run dev` 或 `npm run preview` 启动后，网页会读写该目录。

## 开发

```bash
npm install
npm run dev
```

直接运行 `npm run dev` 即可。服务固定在 **http://127.0.0.1:5173/**，一般会自动打开浏览器；若没有，请手动访问该地址，并保持终端窗口不要关闭。

## 构建

```bash
npm run build
npm run preview
```

`preview` 同样会启用本地 `data/` 读写。纯静态托管（无 Node 服务）时无法写入该目录。
