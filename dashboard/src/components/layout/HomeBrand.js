import { createElement, Fragment } from 'react'
import { Link } from 'react-router-dom'

export default function HomeBrand({ brandMark }) {
  return createElement(Fragment, null,
    createElement(Link, {
      to: '/', 'data-prii-home': '', 'aria-label': 'Home', title: 'Home',
      className: 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current',
    }, createElement('img', { src: brandMark, alt: '', 'aria-hidden': true, className: 'h-6 w-6 rounded-md' })),
    createElement('span', { className: 'text-sm font-semibold text-slate-100' }, 'AguaYLuz'),
  )
}
