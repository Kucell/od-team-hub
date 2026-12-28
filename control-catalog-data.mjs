// Generated from upstream catalog definitions; do not hand-edit.
export default {
  "version": "control-catalog-v1",
  "source": {
    "platformToolboxGrouping": {
      "path": "upstream/PlatformToolboxGrouping.cs",
      "sha256": "1cee6936ead2d7bdc113f5cd6c4f74422f433f3e4e3b75c823fdbfb9130eeb80"
    },
    "platformToolboxGroupingTests": {
      "path": "upstream/PlatformToolboxGroupingTests.cs",
      "sha256": "2e34bddf00be20a7877d1e90a8cff021e25815ed98731a16354accf38a09c56c"
    },
    "platformToolboxCompatibilityFilter": {
      "path": "upstream/PlatformToolboxCompatibilityFilter.cs",
      "sha256": "425e2323977a7f7f2c9d68166b7798ed5fa724db046a4fcc8b373350680a2d5f"
    },
    "pilotControls": {
      "path": "upstream/pilot-controls.v0.1.json",
      "sha256": "fde3b4a262c66e9bfd62f39c160302cf7f2c6e2fd3d5232f9ce94a826af61e96"
    }
  },
  "counts": {
    "catalog": 82,
    "visible": 80,
    "groups": {
      "基础图素": 16,
      "控制与显示": 38,
      "数据可视化": 8,
      "表格曲线": 18
    },
    "compatibility": 2,
    "designOnly": 2
  },
  "groups": [
    {
      "id": "basic",
      "name": "基础图素",
      "items": [
        {
          "type": "rectangle",
          "name": "矩形"
        },
        {
          "type": "ellipse",
          "name": "椭圆"
        },
        {
          "type": "text",
          "name": "文本"
        },
        {
          "type": "line",
          "name": "直线"
        },
        {
          "type": "polyline",
          "name": "折线"
        },
        {
          "type": "freehand",
          "name": "自由曲线"
        },
        {
          "type": "arc",
          "name": "弧弓扇"
        },
        {
          "type": "spline",
          "name": "样条曲线"
        },
        {
          "type": "polygon",
          "name": "多边形"
        },
        {
          "type": "regular-polygon",
          "name": "正多边形"
        },
        {
          "type": "pipe",
          "name": "管道"
        },
        {
          "type": "pipeline",
          "name": "多段管线"
        },
        {
          "type": "image",
          "name": "图片"
        },
        {
          "type": "table",
          "name": "表格"
        },
        {
          "type": "scale",
          "name": "刻度"
        },
        {
          "type": "canvas",
          "name": "画布"
        }
      ]
    },
    {
      "id": "control",
      "name": "控制与显示",
      "items": [
        {
          "type": "button",
          "name": "按钮"
        },
        {
          "type": "switch",
          "name": "开关"
        },
        {
          "type": "multi-state-button",
          "name": "多态按钮"
        },
        {
          "type": "bit-indicator",
          "name": "位指示灯"
        },
        {
          "type": "multi-state-indicator",
          "name": "多态指示灯"
        },
        {
          "type": "combo-box",
          "name": "下拉框"
        },
        {
          "type": "list-box",
          "name": "列表框"
        },
        {
          "type": "numeric-io",
          "name": "数值 I/O"
        },
        {
          "type": "string-io",
          "name": "字符串 I/O"
        },
        {
          "type": "date-time-io",
          "name": "日期时间显示"
        },
        {
          "type": "meter",
          "name": "仪表"
        },
        {
          "type": "flow-bar",
          "name": "流动条"
        },
        {
          "type": "flow-curve-bar",
          "name": "可弯折流动块"
        },
        {
          "type": "animation",
          "name": "动画"
        },
        {
          "type": "timer",
          "name": "定时器"
        },
        {
          "type": "picture-move",
          "name": "图片移动"
        },
        {
          "type": "dynamic-circle",
          "name": "动态圆"
        },
        {
          "type": "dynamic-rectangle",
          "name": "动态矩形"
        },
        {
          "type": "dynamic-image",
          "name": "动态图片"
        },
        {
          "type": "word-button",
          "name": "字按钮"
        },
        {
          "type": "screen-button",
          "name": "画面按钮"
        },
        {
          "type": "function-button",
          "name": "功能按钮"
        },
        {
          "type": "multi-function-button",
          "name": "多功能按钮"
        },
        {
          "type": "radio-button",
          "name": "单选按钮"
        },
        {
          "type": "step-button",
          "name": "步进按钮"
        },
        {
          "type": "qr-code",
          "name": "二维码"
        },
        {
          "type": "dial",
          "name": "表针"
        },
        {
          "type": "scrollbar",
          "name": "滚动条"
        },
        {
          "type": "path-display",
          "name": "路径显示器"
        },
        {
          "type": "multi-window",
          "name": "窗口控件"
        },
        {
          "type": "video",
          "name": "摄像头元件"
        },
        {
          "type": "ascii-keyboard",
          "name": "ASCII 键盘按钮"
        },
        {
          "type": "barcode",
          "name": "条形码"
        },
        {
          "type": "user-view",
          "name": "用户视图"
        },
        {
          "type": "system-diagnostics",
          "name": "系统诊断"
        },
        {
          "type": "code-view",
          "name": "代码视图"
        },
        {
          "type": "pdf-view",
          "name": "PDF 视图"
        },
        {
          "type": "document-browser",
          "name": "浏览器"
        }
      ]
    },
    {
      "id": "dataviz",
      "name": "数据可视化",
      "items": [
        {
          "type": "progress-bar",
          "name": "进度条"
        },
        {
          "type": "slider",
          "name": "滑块"
        },
        {
          "type": "bar-graph",
          "name": "棒图"
        },
        {
          "type": "pie",
          "name": "饼图"
        },
        {
          "type": "data-group",
          "name": "数据群组显示"
        },
        {
          "type": "wall-thickness-chart",
          "name": "壁厚曲线"
        },
        {
          "type": "realtime-weighing",
          "name": "实时称重"
        },
        {
          "type": "sfc-view",
          "name": "SFC 视图"
        }
      ]
    },
    {
      "id": "table",
      "name": "表格曲线",
      "items": [
        {
          "type": "data-record-table",
          "name": "数据记录表"
        },
        {
          "type": "alarm-table",
          "name": "报警表"
        },
        {
          "type": "history-alarm-table",
          "name": "历史报警表"
        },
        {
          "type": "dynamic-alarm-strip",
          "name": "动态报警条"
        },
        {
          "type": "recipe-selector",
          "name": "配方选择器"
        },
        {
          "type": "recipe-display",
          "name": "配方数据显示器"
        },
        {
          "type": "operation-record-table",
          "name": "操作记录表"
        },
        {
          "type": "user-login-table",
          "name": "用户登录表"
        },
        {
          "type": "trend-chart",
          "name": "趋势图"
        },
        {
          "type": "xy-chart",
          "name": "XY图"
        },
        {
          "type": "message-board",
          "name": "留言板"
        },
        {
          "type": "message-display",
          "name": "消息显示"
        },
        {
          "type": "history-trend-chart",
          "name": "历史趋势图"
        },
        {
          "type": "row-column-list",
          "name": "行列式清单"
        },
        {
          "type": "history-data-display",
          "name": "历史数据显示"
        },
        {
          "type": "report-view",
          "name": "报表视图"
        },
        {
          "type": "parameter-table",
          "name": "参数表"
        },
        {
          "type": "historical-weighing",
          "name": "历史称重"
        }
      ]
    }
  ],
  "compatibility": [
    {
      "type": "static-image",
      "name": "静态图片"
    },
    {
      "type": "static-text",
      "name": "静态文本"
    }
  ],
  "designOnly": [
    {
      "type": "sector",
      "name": "扇形"
    },
    {
      "type": "gif-animation",
      "name": "GIF 动画"
    }
  ]
};
