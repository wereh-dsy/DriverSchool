# city-test

游戏主菜单选择 **city-test** 后开始驾驶；也可用游戏地址加 `?ground=city-test` 预选。

来源为用户指定的 Downloads/新城市.city-package.zip，项目 revision 1574，SHA-256：
`744586e4739ecd502395af221c76958f9e5dc86a3b5c566385450052038e4a59`。
保留的源包在 `artifacts/city-test/source.city-package.zip`，未使用上一份桌面导出包。

这是快速可玩版：30 条原始道路展开为普通道路分段、双幅车道、桥隧及六处立交；
保留道路名称、限速和等级转换，加入简化水系、铁路、街区和地标。
使用现有区域流式加载。十车道以两幅五车道表达；一个多口路口展开为两个相邻路口。
站前立交使用现有较大尺寸 cloverstack 预设适配高差，江西立交使用 X 形预设。

不包含精细景观施工；湖岸、建筑与立交曲线均为简化表达。
两个临江辅路及环湖路保留源包中的独立路网关系，未凭投影交叉增加连接。
地图校验中的 junction.weak 为三臂/五臂路口使用通用路口类型的提示；
network.sparse 对应上述三个独立路网。均不是格式错误。

重新生成：`node scripts/build-city-test.mjs [源ZIP路径]`。
生成器校验源清单哈希，直接读取 ZIP 内精确数据，不执行随包脚本。
地图与生成报告分别写入 `src/world/city/maps/city-test.json` 和 `artifacts/city-test/`。

验证：地图 CLI 校验 0 错误、22 个已解释警告；场地目录自测 127 项断言、12 张地图通过。
原完整构建的核心自测按用户要求中止，不能记为通过；用户改为要求轻量构建。
轻量发布使用 `scripts/build-checkpoint.ps1 -BasicValidation`（类型检查、区域基线核验和 Vite 打包）。
轻量构建已成功完成并发布到 `dist`；Vite 打包 17.33 秒，有大分包体积提示，无构建错误。
验证日志：`map-cli-validation.log`、`ground-selftest.log`、`build.log`、`light-build.log`。
