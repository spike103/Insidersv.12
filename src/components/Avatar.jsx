import React from 'react'

// Avatar = cercle coloré avec initiales (pas d'emoji)
// usage : <Avatar user={mockUser} size={40} />  ou  <Avatar initials="SD" color="#2962ff" size={40} />
export default function Avatar({ user, initials: rawInitials, color: rawColor, size = 40, fontSize }) {
  const initials = rawInitials || user?.initials || (
    user?.firstName ? (user.firstName.slice(0,1) + (user.lastName?.slice(0,1) || '')).toUpperCase() : '?'
  )
  const bg = rawColor || user?.avatarColor || '#2962ff'
  const fz = fontSize || Math.round(size * 0.4)

  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: `linear-gradient(135deg, ${bg}, ${bg}cc)`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        color: 'white',
        fontFamily: 'Archivo Black, sans-serif',
        fontSize: fz,
        fontWeight: 900,
        letterSpacing: '0.02em',
        textTransform: 'uppercase',
        userSelect: 'none',
      }}
    >
      {initials}
    </div>
  )
}
