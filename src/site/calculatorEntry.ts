// The calculator page's script: its stylesheet, and the form taken over.
// Separate from calculatorPage.ts so the tests can mount the page without
// a stylesheet import, and so this file is all the HTML has to name.
import './site.css';
import { mountCalculator } from './calculatorPage';

mountCalculator();
