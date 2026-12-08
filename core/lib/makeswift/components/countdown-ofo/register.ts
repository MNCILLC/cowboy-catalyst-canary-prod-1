import {
  Checkbox,
  Color,
  Font,
  Image,
  Number,
  Select,
  Style,
  TextInput,
} from '@makeswift/runtime/controls';

import { CountdownOfo } from '@/vibes/soul/sections/countdown-ofo';
import { runtime } from '~/lib/makeswift/runtime';

runtime.registerComponent(CountdownOfo, {
  type: 'section-countdown-ofo',
  label: 'Sections / Countdown OFO',
  icon: 'text',
  props: {
    className: Style({ properties: [Style.Margin, Style.Padding, Style.Width] }),
    bannerBorderColor: Color({
      label: 'Banner border color',
      description: 'Clear to use the selected style’s default border color.',
    }),
    bannerBorderThickness: Number({
      label: 'Banner border thickness',
      description: 'Border thickness in pixels. Set to 0 to remove the border.',
      defaultValue: 1,
      min: 0,
      step: 1,
      suffix: 'px',
    }),
    bannerCornerRadius: Number({
      label: 'Banner corner radius',
      description: 'Corner radius in pixels. Use 0 for square corners.',
      defaultValue: 0,
      min: 0,
      step: 1,
      suffix: 'px',
    }),
    bannerHeight: TextInput({
      label: 'Banner height',
      description:
        'Height in pixels, such as 300. Leave empty to use Aspect Ratio or automatic sizing.',
      defaultValue: '',
    }),
    minHeight: TextInput({
      label: 'Min Height',
      description: 'Minimum banner height, such as 300px or 40vh. Leave empty for no minimum.',
    }),
    aspectRatio: TextInput({
      label: 'Aspect Ratio',
      description:
        'Banner width-to-height ratio, such as 16 / 9 or 3 / 1. Clear Banner height to size by ratio.',
    }),
    title: TextInput({ label: 'Title', defaultValue: 'The countdown is on' }),
    titleColor: Color({
      label: 'Title color',
      description: 'Clear to use the selected style’s default title color.',
    }),
    titleFont: Font({
      label: 'Title font',
      description: 'Clear to use the selected style’s default title font.',
    }),
    titleFontSize: Number({
      label: 'Title font size',
      description: 'Fixed size in pixels. Leave empty for automatic responsive sizing.',
      min: 1,
      step: 1,
      suffix: 'px',
    }),
    numberColor: Color({
      label: 'Number color',
      description: 'Clear to use the selected style’s default number color.',
    }),
    numberOpacity: Number({
      label: 'Number opacity',
      description: 'Opacity of the numbers only, including the Painted effect.',
      defaultValue: 100,
      min: 0,
      max: 100,
      step: 1,
      suffix: '%',
    }),
    numberFont: Font({
      label: 'Number font',
      description: 'Clear to use the selected style’s default number font.',
    }),
    numberFontSize: Number({
      label: 'Number font size',
      description: 'Fixed size in pixels. Leave empty for automatic responsive sizing.',
      min: 1,
      step: 1,
      suffix: 'px',
    }),
    numberEffect: Select({
      label: 'Effect',
      description: 'Finish applied to the numbers. Painted adds dry-brush texture and rough edges.',
      options: [
        { value: 'none', label: 'None' },
        { value: 'painted', label: 'Painted' },
      ],
      defaultValue: 'none',
    }),
    tileSize: Number({
      label: 'Tile size',
      description:
        'Scales the tiles relative to the banner width. Smaller values reveal more background.',
      defaultValue: 75,
      min: 10,
      max: 100,
      step: 1,
      suffix: '%',
    }),
    centerTilesVertically: Checkbox({
      label: 'Center tiles vertically',
      description: 'Center the number tiles in the banner, with the title above and labels below.',
      defaultValue: false,
    }),
    tileSpacing: Number({
      label: 'Tile spacing',
      description:
        'Gap between tiles in pixels, including rows on mobile. Leave empty for automatic spacing.',
      min: 0,
      step: 1,
      suffix: 'px',
    }),
    tileBackgroundImage: Image({
      label: 'Tile background image',
      description:
        'Choose an image for all number tiles. Clear to use the selected style’s default: wood for Old West, no image for Modern Digital, shaded charcoal for 70s Flip.',
      format: Image.Format.URL,
    }),
    labelColor: Color({
      label: 'Label color',
      description:
        'Color of all visible unit labels. Clear to use the selected style’s default label color.',
    }),
    labelFont: Font({
      label: 'Label font',
      description:
        'Font for all visible unit labels. Clear to use the selected style’s default label font.',
    }),
    labelFontSize: Number({
      label: 'Label font size',
      description:
        'Size of all visible unit labels in pixels. Leave empty for automatic responsive sizing.',
      min: 1,
      step: 1,
      suffix: 'px',
    }),
    targetDate: TextInput({
      label: 'Target date',
      description: 'YYYY-MM-DD, for example 2027-07-04. Uses each visitor’s local time zone.',
    }),
    targetTime: TextInput({
      label: 'Target time',
      description: '24-hour local time: HH:MM or HH:MM:SS, for example 21:00.',
      defaultValue: '00:00',
    }),
    flip: Select({
      label: 'Flip',
      description: 'Style default uses None for Modern Digital and Half for Old West and 70s Flip.',
      options: [
        { value: 'style-default', label: 'Style default' },
        { value: 'none', label: 'None' },
        { value: 'half', label: 'Half' },
        { value: 'full', label: 'Full' },
      ],
      defaultValue: 'style-default',
    }),
    backgroundImage: Image({
      label: 'Background image',
      description:
        'Fits the entire image without cropping. Different aspect ratios leave empty space. Clear to use the selected style’s default background.',
      format: Image.Format.URL,
    }),
    showSeconds: Checkbox({
      label: 'Show seconds',
      description:
        'Show the seconds tile and label. Turn off to show only days, hours, and minutes.',
      defaultValue: true,
    }),
    transparentBackground: Checkbox({
      label: 'Transparent background',
      description: 'Show only the title, number tiles, and labels over your page background.',
      defaultValue: false,
    }),
    appearance: Select({
      label: 'Style',
      options: [
        { value: 'old-west', label: 'Old West' },
        { value: 'modern-digital', label: 'Modern Digital' },
        { value: '70s-flip', label: '70s Flip' },
      ],
      defaultValue: 'old-west',
    }),
  },
});
